#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>

@interface KnockGroupDocuments : NSObject <RCTBridgeModule>
@property(nonatomic, strong) NSURL *root;
@end

@implementation KnockGroupDocuments

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init {
  if ((self = [super init])) {
    NSURL *cache = [[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
    _root = [cache URLByAppendingPathComponent:@"knock-group-documents" isDirectory:YES];
    [[NSFileManager defaultManager] removeItemAtURL:_root error:nil];
  }
  return self;
}

RCT_REMAP_METHOD(stage, stage:(NSString *)filename
                  data:(NSString *)data
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSUInteger limit = 40 * 1024 * 1024;
  NSData *bytes = data.length <= ((limit + 2) / 3) * 4 ? [[NSData alloc] initWithBase64EncodedString:data options:0] : nil;
  if (!bytes.length || bytes.length > limit) {
    reject(@"document_unavailable", @"Could not prepare the document.", nil);
    return;
  }
  NSString *documentId = [NSUUID UUID].UUIDString;
  NSURL *directory = [self.root URLByAppendingPathComponent:documentId isDirectory:YES];
  NSMutableCharacterSet *invalid = [[NSCharacterSet controlCharacterSet] mutableCopy];
  [invalid addCharactersInString:@"/\\:"];
  NSString *name = [[filename componentsSeparatedByCharactersInSet:invalid] componentsJoinedByString:@"_"];
  if (name.length == 0 || [name isEqualToString:@"."] || [name isEqualToString:@".."]) name = @"Attachment";
  if (name.length > 96) name = [name substringWithRange:[name rangeOfComposedCharacterSequencesForRange:NSMakeRange(name.length - 96, 96)]];
  NSURL *file = [directory URLByAppendingPathComponent:name isDirectory:NO];
  NSFileManager *files = [NSFileManager defaultManager];
  NSError *error = nil;
  if (![files createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:&error] ||
      ![bytes writeToURL:file options:NSDataWritingAtomic | NSDataWritingFileProtectionComplete error:&error]) {
    [files removeItemAtURL:directory error:nil];
    reject(@"document_unavailable", @"Could not prepare the document.", error);
    return;
  }
  resolve(@{ @"id": documentId, @"uri": file.absoluteString });
}

RCT_REMAP_METHOD(discard, discard:(NSString *)documentId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSUUID *identifier = [[NSUUID alloc] initWithUUIDString:documentId];
  if (identifier) {
    NSURL *directory = [self.root URLByAppendingPathComponent:identifier.UUIDString isDirectory:YES];
    [[NSFileManager defaultManager] removeItemAtURL:directory error:nil];
  }
  resolve(nil);
}

@end
