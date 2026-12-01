#import <CoreLocation/CoreLocation.h>
#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

@interface KnockChatLocation : NSObject <RCTBridgeModule, CLLocationManagerDelegate, NSURLSessionTaskDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, strong) CLLocationManager *permissionManager;
@property(nonatomic, strong) NSMutableArray<RCTPromiseResolveBlock> *permissionWaiters;
@property(nonatomic, copy) NSString *activeId;
@property(nonatomic, strong) NSURL *endpoint;
@property(nonatomic, copy) NSString *writer;
@property(nonatomic) NSTimeInterval expiresAt;
@property(nonatomic) NSTimeInterval lastAttempt;
@property(nonatomic, strong) NSTimer *expiry;
@property(nonatomic, strong) NSURLSession *network;
@property(nonatomic, strong) NSURLSessionDataTask *request;
@end

@implementation KnockChatLocation

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

RCT_REMAP_METHOD(requestPermission, requestPermissionWithResolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  CLLocationManager *manager = self.permissionManager ?: [[CLLocationManager alloc] init];
  CLAuthorizationStatus status = manager.authorizationStatus;
  if (status != kCLAuthorizationStatusNotDetermined) {
    BOOL allowed = status == kCLAuthorizationStatusAuthorizedWhenInUse || status == kCLAuthorizationStatusAuthorizedAlways;
    if (self.permissionManager) [self completePermissionRequest:allowed];
    resolve(@(allowed));
    return;
  }
  if (self.permissionManager) {
    [self.permissionWaiters addObject:[resolve copy]];
    return;
  }
  self.permissionWaiters = [NSMutableArray arrayWithObject:[resolve copy]];
  self.permissionManager = manager;
  manager.delegate = self;
  [manager requestWhenInUseAuthorization];
}

- (void)completePermissionRequest:(BOOL)allowed {
  NSArray<RCTPromiseResolveBlock> *waiters = [self.permissionWaiters copy];
  self.permissionWaiters = nil;
  self.permissionManager.delegate = nil;
  self.permissionManager = nil;
  for (RCTPromiseResolveBlock resolve in waiters) resolve(@(allowed));
}

RCT_REMAP_METHOD(start, start:(NSString *)identifier
                  endpoint:(NSString *)endpoint
                  writer:(NSString *)writer
                  expiresAtMilliseconds:(nonnull NSNumber *)expiresAtMilliseconds
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    reject(@"location_unavailable", @"Open Knock before sharing live location.", nil);
    return;
  }
  CLLocationManager *manager = [[CLLocationManager alloc] init];
  CLAuthorizationStatus status = manager.authorizationStatus;
  if (status != kCLAuthorizationStatusAuthorizedWhenInUse && status != kCLAuthorizationStatusAuthorizedAlways) {
    reject(@"location_unavailable", @"Allow location access before sharing live location.", nil);
    return;
  }
  NSURL *url = [NSURL URLWithString:endpoint];
  NSTimeInterval expiresAt = expiresAtMilliseconds.doubleValue / 1000.0;
  NSTimeInterval remaining = expiresAt - NSDate.date.timeIntervalSince1970;
  if (!url || remaining <= 0 || ![CLLocationManager locationServicesEnabled]) {
    reject(@"location_unavailable", @"Live location could not start.", nil);
    return;
  }

  [self stopCapture];
  self.activeId = identifier;
  self.expiresAt = expiresAt;
  self.endpoint = url;
  self.writer = writer;
  self.manager = manager;
  manager.delegate = self;
  manager.desiredAccuracy = kCLLocationAccuracyBest;
  manager.distanceFilter = kCLDistanceFilterNone;
  manager.activityType = CLActivityTypeOther;
  manager.allowsBackgroundLocationUpdates = YES;
  manager.showsBackgroundLocationIndicator = YES;
  manager.pausesLocationUpdatesAutomatically = NO;
  NSURLSessionConfiguration *configuration = NSURLSessionConfiguration.ephemeralSessionConfiguration;
  configuration.timeoutIntervalForRequest = 6;
  configuration.HTTPShouldSetCookies = NO;
  self.network = [NSURLSession sessionWithConfiguration:configuration delegate:self delegateQueue:nil];
  self.expiry = [NSTimer scheduledTimerWithTimeInterval:remaining target:self selector:@selector(expire:) userInfo:nil repeats:NO];
  [manager startUpdatingLocation];
  resolve(nil);
}

RCT_REMAP_METHOD(stop, stop:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if ([self.activeId isEqualToString:identifier]) [self stopCapture];
  resolve(nil);
}

RCT_REMAP_METHOD(isActive, isActive:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  resolve(@([self.activeId isEqualToString:identifier]));
}

- (void)expire:(NSTimer *)timer { [self stopCapture]; }

- (void)stopCapture {
  self.activeId = nil;
  [self.manager stopUpdatingLocation];
  self.manager.allowsBackgroundLocationUpdates = NO;
  self.manager.delegate = nil;
  self.manager = nil;
  [self.expiry invalidate];
  self.expiry = nil;
  [self.request cancel];
  self.request = nil;
  [self.network invalidateAndCancel];
  self.network = nil;
  self.endpoint = nil;
  self.writer = nil;
  self.lastAttempt = 0;
}

- (void)invalidate {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self stopCapture];
    [self completePermissionRequest:NO];
  });
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  CLAuthorizationStatus status = manager.authorizationStatus;
  if (manager == self.permissionManager && status != kCLAuthorizationStatusNotDetermined) {
    [self completePermissionRequest:status == kCLAuthorizationStatusAuthorizedWhenInUse || status == kCLAuthorizationStatusAuthorizedAlways];
    return;
  }
  if (manager == self.manager && (status == kCLAuthorizationStatusDenied || status == kCLAuthorizationStatusRestricted)) {
    [self stopCapture];
  }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
  CLLocation *location = locations.lastObject;
  if (manager != self.manager || !self.activeId || !location || location.horizontalAccuracy < 0) return;
  if (NSDate.date.timeIntervalSince1970 >= self.expiresAt) {
    [self stopCapture];
    return;
  }
  NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
  if (self.request || (self.lastAttempt > 0 && now - self.lastAttempt < 12)) return;
  self.lastAttempt = now;
  NSISO8601DateFormatter *formatter = [[NSISO8601DateFormatter alloc] init];
  formatter.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
  NSDictionary *point = @{
    @"latitude": @(location.coordinate.latitude), @"longitude": @(location.coordinate.longitude),
    @"accuracy": @(location.horizontalAccuracy), @"recordedAt": [formatter stringFromDate:location.timestamp]
  };
  NSMutableURLRequest *urlRequest = [NSMutableURLRequest requestWithURL:self.endpoint];
  urlRequest.HTTPMethod = @"POST";
  [urlRequest setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
  [urlRequest setValue:self.writer forHTTPHeaderField:@"x-live-location-writer"];
  urlRequest.HTTPBody = [NSJSONSerialization dataWithJSONObject:point options:0 error:nil];
  NSURLSession *currentNetwork = self.network;
  __weak KnockChatLocation *weakSelf = self;
  self.request = [currentNetwork dataTaskWithRequest:urlRequest completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      KnockChatLocation *owner = weakSelf;
      if (owner.network != currentNetwork) return;
      owner.request = nil;
      if (![response isKindOfClass:NSHTTPURLResponse.class]) return;
      NSInteger status = ((NSHTTPURLResponse *)response).statusCode;
      if (status == 401 || status == 403 || status == 404 || status == 410) [owner stopCapture];
    });
  }];
  [self.request resume];
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil);
}

@end
