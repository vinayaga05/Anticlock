#import <AudioToolbox/AudioToolbox.h>
#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

@interface KnockTabFeedback : NSObject <RCTBridgeModule>
@property(nonatomic, strong) UISelectionFeedbackGenerator *selection;
@property(nonatomic, assign) SystemSoundID click;
@end

@implementation KnockTabFeedback
RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

RCT_EXPORT_METHOD(prepare) {
  if (!self.selection) self.selection = [UISelectionFeedbackGenerator new];
  [self.selection prepare];
  if (self.click != 0) return;
  NSURL *url = [[NSBundle mainBundle] URLForResource:@"tab-switch-click" withExtension:@"wav"];
  SystemSoundID sound = 0;
  if (url && AudioServicesCreateSystemSoundID((__bridge CFURLRef)url, &sound) == kAudioServicesNoError) {
    // UI sounds obey Sound Effects preferences and the Ring/Silent switch.
    // Do not change the shared audio session used by Clips, calls, or music.
    UInt32 uiSound = 1;
    AudioServicesSetProperty(kAudioServicesPropertyIsUISound, sizeof(sound), &sound,
                            sizeof(uiSound), &uiSound);
    self.click = sound;
  }
}

RCT_EXPORT_METHOD(play) {
  if (!self.selection) [self prepare];
  // UIKit applies the user's System Haptics preference independently of sound.
  [self.selection selectionChanged];
  if (self.click != 0) AudioServicesPlaySystemSound(self.click);
  [self.selection prepare];
}

- (void)dealloc {
  if (_click != 0) AudioServicesDisposeSystemSoundID(_click);
}
@end
