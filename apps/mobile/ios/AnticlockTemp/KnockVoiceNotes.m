#import <AVFoundation/AVFoundation.h>
#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

@interface KnockVoiceNotes : NSObject <RCTBridgeModule>
@property(nonatomic, strong) NSURL *root;
@property(nonatomic, copy) NSString *recordingId;
@property(nonatomic, strong) AVAudioRecorder *recorder;
@property(nonatomic, copy) NSString *previousCategory;
@property(nonatomic, copy) NSString *previousMode;
@property(nonatomic) AVAudioSessionCategoryOptions previousOptions;
@property(nonatomic) NSTimeInterval resumedAt;
@property(nonatomic) NSTimeInterval elapsed;
@end

@implementation KnockVoiceNotes

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

- (instancetype)init {
  if ((self = [super init])) {
    NSURL *cache = [[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
    _root = [cache URLByAppendingPathComponent:@"knock-voice-notes" isDirectory:YES];
    [[NSFileManager defaultManager] removeItemAtURL:_root error:nil];
    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self selector:@selector(cancelOnBackground:)
                   name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:self selector:@selector(interrupt:)
                   name:AVAudioSessionInterruptionNotification object:nil];
  }
  return self;
}

- (void)dealloc {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self cancel:self.recordingId];
}

- (NSURL *)fileFor:(NSString *)identifier {
  NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:identifier];
  return uuid ? [self.root URLByAppendingPathComponent:[uuid.UUIDString stringByAppendingPathExtension:@"m4a"]] : nil;
}

- (void)releaseRecorder {
  [self.recorder stop];
  self.recorder = nil;
  self.recordingId = nil;
  self.resumedAt = 0;
  self.elapsed = 0;
  if (self.previousCategory) {
    AVAudioSession *session = AVAudioSession.sharedInstance;
    [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
    [session setCategory:self.previousCategory mode:self.previousMode options:self.previousOptions error:nil];
    self.previousCategory = nil;
  }
}

- (void)cancel:(NSString *)identifier {
  if (!identifier) return;
  if ([self.recordingId isEqualToString:identifier]) [self releaseRecorder];
  NSURL *file = [self fileFor:identifier];
  if (file) [[NSFileManager defaultManager] removeItemAtURL:file error:nil];
}

- (void)cancelOnBackground:(NSNotification *)notification {
  dispatch_async(dispatch_get_main_queue(), ^{ [self cancel:self.recordingId]; });
}

- (void)interrupt:(NSNotification *)notification {
  if ([notification.userInfo[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue] == AVAudioSessionInterruptionTypeBegan) {
    [self cancelOnBackground:notification];
  }
}

RCT_REMAP_METHOD(start, start:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSURL *file = [self fileFor:identifier];
  if (!file || self.recordingId) {
    reject(@"recording_busy", @"A recording is already in progress.", nil);
    return;
  }
  self.recordingId = identifier;
  void (^permission)(BOOL) = ^(BOOL allowed) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (![self.recordingId isEqualToString:identifier]) {
        reject(@"recording_ended", @"This recording has ended.", nil);
        return;
      }
      if (!allowed || UIApplication.sharedApplication.applicationState == UIApplicationStateBackground) {
        [self cancel:identifier];
        reject(@"microphone_denied", @"Allow microphone access to record a voice message.", nil);
        return;
      }

      AVAudioSession *session = AVAudioSession.sharedInstance;
      self.previousCategory = session.category;
      self.previousMode = session.mode;
      self.previousOptions = session.categoryOptions;
      NSError *error = nil;
      NSFileManager *manager = NSFileManager.defaultManager;
      NSDictionary *settings = @{
        AVFormatIDKey: @(kAudioFormatMPEG4AAC),
        AVSampleRateKey: @44100,
        AVNumberOfChannelsKey: @1,
        AVEncoderBitRateKey: @64000,
      };
      if ([manager createDirectoryAtURL:self.root withIntermediateDirectories:YES attributes:nil error:&error] &&
          [session setCategory:AVAudioSessionCategoryRecord mode:AVAudioSessionModeDefault options:0 error:&error] &&
          [session setActive:YES error:&error]) {
        self.recorder = [[AVAudioRecorder alloc] initWithURL:file settings:settings error:&error];
      }
      if (![self.recorder record]) {
        [self cancel:identifier];
        reject(@"recording_failed", @"Could not start recording.", error);
        return;
      }
      self.resumedAt = NSProcessInfo.processInfo.systemUptime;
      resolve(nil);
    });
  };
  if (@available(iOS 17.0, *)) {
    [AVAudioApplication requestRecordPermissionWithCompletionHandler:permission];
  } else {
    [AVAudioSession.sharedInstance requestRecordPermission:permission];
  }
}

RCT_REMAP_METHOD(pause, pause:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if (![self.recordingId isEqualToString:identifier] || !self.recorder.isRecording) {
    reject(@"recording_ended", @"This recording has ended.", nil);
    return;
  }
  [self.recorder pause];
  self.elapsed += NSProcessInfo.processInfo.systemUptime - self.resumedAt;
  self.resumedAt = 0;
  resolve(nil);
}

RCT_REMAP_METHOD(resume, resume:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if (![self.recordingId isEqualToString:identifier] || ![self.recorder record]) {
    [self cancel:identifier];
    reject(@"recording_ended", @"This recording has ended.", nil);
    return;
  }
  self.resumedAt = NSProcessInfo.processInfo.systemUptime;
  resolve(nil);
}

RCT_REMAP_METHOD(finish, finish:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  if (![self.recordingId isEqualToString:identifier] || !self.recorder) {
    reject(@"recording_ended", @"This recording has ended.", nil);
    return;
  }
  NSTimeInterval elapsed = self.elapsed;
  if (self.resumedAt > 0) elapsed += NSProcessInfo.processInfo.systemUptime - self.resumedAt;
  [self releaseRecorder];
  NSURL *file = [self fileFor:identifier];
  NSNumber *size = nil;
  [file getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
  if (size.longLongValue == 0 || elapsed < 0.3) {
    [self cancel:identifier];
    reject(@"recording_failed", @"Record at least a moment of audio and try again.", nil);
    return;
  }
  resolve(@{ @"uri": file.absoluteString, @"fileSize": size, @"durationMs": @((NSInteger)round(elapsed * 1000)) });
}

RCT_REMAP_METHOD(discard, discard:(NSString *)identifier
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  [self cancel:identifier];
  resolve(nil);
}

@end
