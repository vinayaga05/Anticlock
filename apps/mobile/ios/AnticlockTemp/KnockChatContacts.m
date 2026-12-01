#import <ContactsUI/ContactsUI.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>

@interface KnockChatContacts : NSObject <RCTBridgeModule, CNContactPickerDelegate>
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
- (void)finish:(id)selection;
@end

@implementation KnockChatContacts

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_REMAP_METHOD(pick, pickWithResolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = RCTPresentedViewController();
    if (self.resolve || !presenter) {
      reject(@"picker_unavailable", @"Could not open Contacts.", nil);
      return;
    }

    // The system picker grants access only to the one contact selected by the user.
    CNContactPickerViewController *picker = [CNContactPickerViewController new];
    picker.delegate = self;
    picker.displayedPropertyKeys = @[CNContactPhoneNumbersKey, CNContactEmailAddressesKey];
    picker.predicateForSelectionOfContact = [NSPredicate predicateWithValue:YES];
    self.resolve = resolve;
    [presenter presentViewController:picker animated:YES completion:nil];
  });
}

- (void)contactPickerDidCancel:(CNContactPickerViewController *)picker {
  [self finish:nil];
}

- (void)contactPicker:(CNContactPickerViewController *)picker didSelectContact:(CNContact *)contact {
  id<CNKeyDescriptor> nameKeys = [CNContactFormatter descriptorForRequiredKeysForStyle:CNContactFormatterStyleFullName];
  NSString *displayName = [contact areKeysAvailable:@[nameKeys]]
    ? [CNContactFormatter stringFromContact:contact style:CNContactFormatterStyleFullName]
    : nil;
  if (!displayName.length) {
    NSMutableArray<NSString *> *pieces = [NSMutableArray new];
    if ([contact isKeyAvailable:CNContactGivenNameKey] && contact.givenName.length) [pieces addObject:contact.givenName];
    if ([contact isKeyAvailable:CNContactFamilyNameKey] && contact.familyName.length) [pieces addObject:contact.familyName];
    displayName = [pieces componentsJoinedByString:@" "];
  }
  NSMutableOrderedSet *phones = [NSMutableOrderedSet new];
  if ([contact isKeyAvailable:CNContactPhoneNumbersKey]) {
    for (CNLabeledValue<CNPhoneNumber *> *field in contact.phoneNumbers) {
      if (field.value.stringValue.length) [phones addObject:field.value.stringValue];
      if (phones.count == 10) break;
    }
  }
  NSMutableOrderedSet *emails = [NSMutableOrderedSet new];
  if ([contact isKeyAvailable:CNContactEmailAddressesKey]) {
    for (CNLabeledValue<NSString *> *field in contact.emailAddresses) {
      if (field.value.length) [emails addObject:field.value];
      if (emails.count == 10) break;
    }
  }
  [self finish:@{@"displayName": displayName ?: @"", @"phones": phones.array, @"emails": emails.array}];
}

- (void)finish:(id)selection {
  RCTPromiseResolveBlock resolve = self.resolve;
  self.resolve = nil;
  if (resolve) resolve(selection);
}

@end
