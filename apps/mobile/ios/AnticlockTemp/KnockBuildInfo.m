#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>

@interface KnockBuildInfo : NSObject <RCTBridgeModule>
@end

@implementation KnockBuildInfo

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (NSDictionary *)constantsToExport {
  NSBundle *bundle = NSBundle.mainBundle;
  NSString *applicationId = bundle.bundleIdentifier ?: @"";
  return @{
    @"staging": @([applicationId isEqualToString:@"com.anticlock.app.staging"]),
    @"version": [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"",
    @"build": [bundle objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"",
    @"applicationId": applicationId,
    @"stagingApiOrigin": [bundle objectForInfoDictionaryKey:@"KnockStagingApiOrigin"] ?: @"",
  };
}

@end
