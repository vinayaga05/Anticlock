#import <ContactsUI/ContactsUI.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>

@interface KnockReferral : NSObject <RCTBridgeModule, CNContactPickerDelegate>
@property(nonatomic, copy) RCTPromiseResolveBlock pickerResolve;
@end

@implementation KnockReferral

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_REMAP_METHOD(pickPhoneContact, pickWithResolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = RCTPresentedViewController();
    if (self.pickerResolve || !presenter) {
      reject(@"picker_unavailable", @"Could not open Contacts.", nil);
      return;
    }
    CNContactPickerViewController *picker = [CNContactPickerViewController new];
    picker.delegate = self;
    picker.displayedPropertyKeys = @[CNContactPhoneNumbersKey];
    picker.predicateForEnablingContact = [NSPredicate predicateWithFormat:@"phoneNumbers.@count > 0"];
    picker.predicateForSelectionOfContact = [NSPredicate predicateWithValue:NO];
    picker.predicateForSelectionOfProperty = [NSPredicate predicateWithFormat:@"key == %@", CNContactPhoneNumbersKey];
    self.pickerResolve = resolve;
    [presenter presentViewController:picker animated:YES completion:nil];
  });
}

- (void)contactPickerDidCancel:(CNContactPickerViewController *)picker {
  [self finish:nil];
}

- (void)contactPicker:(CNContactPickerViewController *)picker didSelectContactProperty:(CNContactProperty *)property {
  CNPhoneNumber *number = [property.value isKindOfClass:CNPhoneNumber.class] ? property.value : nil;
  [self finish:number.stringValue];
}

- (void)finish:(NSString *)phone {
  RCTPromiseResolveBlock resolve = self.pickerResolve;
  self.pickerResolve = nil;
  if (resolve) resolve(phone);
}

@end
