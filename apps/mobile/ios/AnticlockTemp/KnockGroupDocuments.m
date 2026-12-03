#import <Foundation/Foundation.h>
#import <Photos/Photos.h>
#import <React/RCTBridgeModule.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface KnockGroupDocuments : NSObject <RCTBridgeModule>
@property(nonatomic, strong) NSURL *root;
@property(nonatomic, strong) NSMutableSet<NSString *> *active;
@end

@implementation KnockGroupDocuments

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init {
  if ((self = [super init])) {
    NSURL *cache = [[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
    _root = [cache URLByAppendingPathComponent:@"knock-group-documents" isDirectory:YES];
    _active = [NSMutableSet set];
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
  [self.active addObject:documentId];
  resolve(@{ @"id": documentId, @"uri": file.absoluteString });
}

RCT_REMAP_METHOD(discard, discard:(NSString *)documentId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSUUID *identifier = [[NSUUID alloc] initWithUUIDString:documentId];
  if (identifier) {
    [self.active removeObject:identifier.UUIDString];
    NSURL *directory = [self.root URLByAppendingPathComponent:identifier.UUIDString isDirectory:YES];
    [[NSFileManager defaultManager] removeItemAtURL:directory error:nil];
  }
  resolve(nil);
}

RCT_REMAP_METHOD(freeTempStorage, freeTempStorage:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSFileManager *files = [NSFileManager defaultManager];
  NSArray<NSURL *> *directories = [files contentsOfDirectoryAtURL:self.root includingPropertiesForKeys:nil options:0 error:nil];
  unsigned long long removed = 0;
  for (NSURL *directory in directories) {
    NSString *identifier = directory.lastPathComponent;
    if (![[NSUUID alloc] initWithUUIDString:identifier] || [self.active containsObject:identifier]) continue;
    NSArray<NSURL *> *children = [files contentsOfDirectoryAtURL:directory includingPropertiesForKeys:nil options:0 error:nil];
    for (NSURL *file in children) {
      NSDictionary *attributes = [files attributesOfItemAtPath:file.path error:nil];
      if ([attributes[NSFileType] isEqualToString:NSFileTypeRegular] && [files removeItemAtURL:file error:nil]) {
        removed += [attributes fileSize];
      }
    }
    // Only remove an empty folder so a partial cleanup never overstates bytes reclaimed.
    NSArray<NSString *> *remaining = [files contentsOfDirectoryAtPath:directory.path error:nil];
    if (remaining && remaining.count == 0) [files removeItemAtURL:directory error:nil];
  }
  resolve(@(removed));
}

RCT_REMAP_METHOD(saveToPhotos, saveToPhotos:(NSString *)documentId
                  mimeType:(NSString *)mimeType
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  BOOL video = [mimeType hasPrefix:@"video/"];
  if (![self.active containsObject:documentId] || (!video && ![mimeType hasPrefix:@"image/"])) {
    reject(@"media_unavailable", @"This media is no longer available.", nil);
    return;
  }
  NSURL *directory = [self.root URLByAppendingPathComponent:documentId isDirectory:YES];
  NSArray<NSURL *> *files = [[NSFileManager defaultManager] contentsOfDirectoryAtURL:directory includingPropertiesForKeys:nil options:0 error:nil];
  if (files.count != 1) {
    reject(@"media_unavailable", @"This media is no longer available.", nil);
    return;
  }
  NSURL *source = files.firstObject;
  [PHPhotoLibrary requestAuthorizationForAccessLevel:PHAccessLevelAddOnly handler:^(PHAuthorizationStatus status) {
    if (status != PHAuthorizationStatusAuthorized && status != PHAuthorizationStatusLimited) {
      reject(@"photos_permission", @"Allow Knock to add photos in Settings.", nil);
      return;
    }
    if (![[NSFileManager defaultManager] fileExistsAtPath:source.path]) {
      reject(@"media_unavailable", @"This media is no longer available.", nil);
      return;
    }
    [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
      PHAssetResourceCreationOptions *options = [[PHAssetResourceCreationOptions alloc] init];
      options.originalFilename = source.lastPathComponent;
      options.uniformTypeIdentifier = [UTType typeWithMIMEType:mimeType].identifier;
      PHAssetCreationRequest *asset = [PHAssetCreationRequest creationRequestForAsset];
      [asset addResourceWithType:video ? PHAssetResourceTypeVideo : PHAssetResourceTypePhoto fileURL:source options:options];
    } completionHandler:^(BOOL success, NSError *error) {
      if (success) resolve(nil);
      else reject(@"media_save_failed", @"Could not save this media to Photos.", error);
    }];
  }];
}

@end
