#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

@interface KnockGlassMaterialView : UIView
@property (nonatomic) CGFloat cornerRadius;
@property (nonatomic) BOOL dark;
@end

@implementation KnockGlassMaterialView {
  UIVisualEffectView *_material;
}

- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    self.userInteractionEnabled = NO;
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
    if (@available(iOS 26.0, *)) {
      // React Native owns the tab targets and pill animation. UIKit only renders
      // the backdrop so it cannot participate in the pager's touch handling.
      UIGlassEffect *effect = [UIGlassEffect effectWithStyle:UIGlassEffectStyleRegular];
      _material = [[UIVisualEffectView alloc] initWithEffect:effect];
      _material.userInteractionEnabled = NO;
      [self addSubview:_material];
    }
#endif
  }
  return self;
}

- (void)setCornerRadius:(CGFloat)cornerRadius {
  _cornerRadius = cornerRadius;
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
  if (@available(iOS 26.0, *)) {
    _material.cornerConfiguration = [UICornerConfiguration capsuleConfigurationWithMaximumRadius:cornerRadius];
  }
#endif
}

- (void)setDark:(BOOL)dark {
  _dark = dark;
  self.overrideUserInterfaceStyle = dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
}

- (void)layoutSubviews {
  [super layoutSubviews];
  _material.frame = self.bounds;
}

@end

@interface KnockGlassMaterialManager : RCTViewManager
@end

@implementation KnockGlassMaterialManager
RCT_EXPORT_MODULE(KnockGlassMaterial)
RCT_EXPORT_VIEW_PROPERTY(cornerRadius, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(dark, BOOL)

- (UIView *)view {
  return [KnockGlassMaterialView new];
}
@end

#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>
#import <React/RCTBridgeModule.h>

static AVPlayerLayer *KnockVisiblePlayerLayer(CALayer *layer, CGPoint point) {
  if (layer.hidden || layer.opacity < 0.05f) return nil;
  if (layer.masksToBounds && !CGRectContainsPoint(layer.bounds, point)) return nil;
  if ([layer isKindOfClass:AVPlayerLayer.class]) {
    AVPlayerLayer *video = (AVPlayerLayer *)layer;
    return video.readyForDisplay && CGRectContainsPoint(video.videoRect, point) ? video : nil;
  }
  for (CALayer *child in layer.sublayers.reverseObjectEnumerator) {
    AVPlayerLayer *video = KnockVisiblePlayerLayer(child, [child convertPoint:point fromLayer:layer]);
    if (video) return video;
  }
  return nil;
}

@interface KnockGlyphFrame : NSObject
@property (nonatomic, strong) AVPlayerItemVideoOutput *output;
@property (nonatomic, strong) NSData *pixels;
@property (nonatomic, strong) CIImage *image;
@end
@implementation KnockGlyphFrame
@end

@interface KnockGlyphContrast : NSObject <RCTBridgeModule>
@end

@implementation KnockGlyphContrast {
  NSMapTable<AVPlayerItem *, KnockGlyphFrame *> *_outputs;
  CIContext *_imageContext;
}
RCT_EXPORT_MODULE()

// UIKit snapshots can omit the hardware video plane. Read the displayed
// player's current decoded frame for that portion of the backdrop.
- (NSNumber *)videoInkAtPoint:(CGPoint)point layer:(AVPlayerLayer *)layer window:(UIWindow *)window
                       used:(NSMutableSet<AVPlayerItem *> *)used {
  AVPlayerItem *item = layer.player.currentItem;
  if (!item) return nil;
  KnockGlyphFrame *frame = [_outputs objectForKey:item];
  if (!frame) {
    frame = [KnockGlyphFrame new];
    frame.output = [[AVPlayerItemVideoOutput alloc] initWithPixelBufferAttributes:
      @{(NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA)}];
    [item addOutput:frame.output];
    [_outputs setObject:frame forKey:item];
  }
  BOOL firstSample = ![used containsObject:item];
  [used addObject:item];
  CMTime time = [frame.output itemTimeForHostTime:CACurrentMediaTime()];
  if (firstSample && (!frame.pixels || [frame.output hasNewPixelBufferForItemTime:time])) {
    CVPixelBufferRef buffer = [frame.output copyPixelBufferForItemTime:time itemTimeForDisplay:NULL];
    if (buffer) {
      frame.image = [CIImage imageWithCVPixelBuffer:buffer];
      CIImage *image = frame.image;
      const CGFloat side = 48;
      image = [image imageByApplyingTransform:CGAffineTransformMakeScale(
        side / CGRectGetWidth(image.extent), side / CGRectGetHeight(image.extent))];
      NSMutableData *pixels = [NSMutableData dataWithLength:48 * 48 * 4];
      CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
      [_imageContext render:image toBitmap:pixels.mutableBytes rowBytes:48 * 4
                       bounds:CGRectMake(0, 0, side, side) format:kCIFormatRGBA8 colorSpace:space];
      CGColorSpaceRelease(space);
      frame.pixels = pixels;
      CVPixelBufferRelease(buffer);
    }
  }
  if (!frame.pixels) return nil;
  CGRect rect = layer.videoRect;
  CGPoint local = [layer convertPoint:point fromLayer:window.layer];
  NSInteger x = floor((local.x - rect.origin.x) / rect.size.width * 48);
  NSInteger y = floor((CGRectGetMaxY(rect) - local.y) / rect.size.height * 48);
  if (x < 0 || x >= 48 || y < 0 || y >= 48) return nil;
  const uint8_t *rgb = (const uint8_t *)frame.pixels.bytes + (y * 48 + x) * 4;
  return @((0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255.0);
}

// Reuse the already decoded video frame for Flash's native-view handoff.
// Encoding runs off the main thread and never reloads or transcodes the video.
RCT_EXPORT_METHOD(captureVideoFrame:(NSDictionary *)region
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindow *window = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
      if (![scene isKindOfClass:UIWindowScene.class] ||
          scene.activationState != UISceneActivationStateForegroundActive) continue;
      for (UIWindow *candidate in ((UIWindowScene *)scene).windows) {
        if (candidate.isKeyWindow) { window = candidate; break; }
      }
    }
    if (!window) { resolve(NSNull.null); return; }
    CGRect rect = region.count ? CGRectMake([region[@"x"] doubleValue], [region[@"y"] doubleValue],
      [region[@"width"] doubleValue], [region[@"height"] doubleValue]) : window.bounds;
    rect = CGRectIntersection(rect, window.bounds);
    if (CGRectIsEmpty(rect) || CGRectIsNull(rect)) { resolve(NSNull.null); return; }
    AVPlayerLayer *layer = KnockVisiblePlayerLayer(window.layer,
      CGPointMake(CGRectGetMidX(rect), CGRectGetMidY(rect)));
    AVPlayerItem *item = layer.player.currentItem;
    KnockGlyphFrame *frame = item ? [self->_outputs objectForKey:item] : nil;
    if (!item) { resolve(NSNull.null); return; }
    BOOL temporary = frame.output == nil;
    AVPlayerItemVideoOutput *output = frame.output ?: [[AVPlayerItemVideoOutput alloc]
      initWithPixelBufferAttributes:@{(NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA)}];
    if (temporary) [item addOutput:output];
    if (!self->_imageContext) self->_imageContext = [CIContext contextWithOptions:nil];
    void (^readFrame)(void) = ^{
      CVPixelBufferRef buffer = [output copyPixelBufferForItemTime:item.currentTime itemTimeForDisplay:NULL];
      CIImage *image = buffer ? [CIImage imageWithCVPixelBuffer:buffer] : frame.image;
      if (buffer) CVPixelBufferRelease(buffer);
      if (temporary) [item removeOutput:output];
      if (!image) { resolve(NSNull.null); return; }
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        CGFloat scale = MIN(1, 1080 / MAX(CGRectGetWidth(image.extent), CGRectGetHeight(image.extent)));
        CIImage *scaled = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
        CGImageRef cgImage = [self->_imageContext createCGImage:scaled fromRect:scaled.extent];
        if (!cgImage) { resolve(NSNull.null); return; }
        NSData *jpeg = UIImageJPEGRepresentation([UIImage imageWithCGImage:cgImage], 0.85);
        CGImageRelease(cgImage);
        resolve(jpeg ? [@"data:image/jpeg;base64," stringByAppendingString:
          [jpeg base64EncodedStringWithOptions:0]] : (id)NSNull.null);
      });
    };
    // With no existing output, let the running decoder deliver its next frame.
    if (temporary) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 33 * NSEC_PER_MSEC), dispatch_get_main_queue(), readFrame);
    else readFrame();
  });
}

RCT_EXPORT_METHOD(sample:(NSArray<NSDictionary *> *)regions
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindow *window = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
      if (scene.activationState != UISceneActivationStateForegroundActive ||
          ![scene isKindOfClass:UIWindowScene.class]) continue;
      for (UIWindow *candidate in ((UIWindowScene *)scene).windows) {
        if (candidate.isKeyWindow) { window = candidate; break; }
      }
      if (window) break;
    }
    if (!window || CGRectIsEmpty(window.bounds)) { resolve(@[]); return; }
    if (!self->_outputs) self->_outputs = [NSMapTable weakToStrongObjectsMapTable];
    if (!self->_imageContext) self->_imageContext = [CIContext contextWithOptions:nil];
    CGFloat scale = 320 / MAX(window.bounds.size.width, window.bounds.size.height);
    UIGraphicsBeginImageContextWithOptions(window.bounds.size, YES, scale);
    BOOL drew = [window drawViewHierarchyInRect:window.bounds afterScreenUpdates:NO];
    UIImage *image = UIGraphicsGetImageFromCurrentImageContext();
    UIGraphicsEndImageContext();
    if (!drew || !image.CGImage) { resolve(@[]); return; }
    size_t width = CGImageGetWidth(image.CGImage), height = CGImageGetHeight(image.CGImage);
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(NULL, width, height, 8, width * 4, space,
      kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(space);
    if (!context) { resolve(@[]); return; }
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), image.CGImage);
    const uint8_t *pixels = CGBitmapContextGetData(context);
    NSMutableArray *values = [NSMutableArray arrayWithCapacity:regions.count];
    NSMutableSet *used = [NSMutableSet set];
    for (NSDictionary *region in regions) {
      CGFloat x = [region[@"x"] doubleValue], y = [region[@"y"] doubleValue];
      if (!CGRectContainsPoint(window.bounds, CGPointMake(x, y))) {
        [values addObject:NSNull.null];
        continue;
      }
      CGFloat radius = [region[@"size"] doubleValue] * 0.64;
      AVPlayerLayer *videoLayer = nil;
      BOOL checkedVideoLayer = NO;
      NSMutableArray<NSNumber *> *samples = [NSMutableArray array];
      for (NSInteger dx = -1; dx <= 1; ++dx) for (NSInteger dy = -1; dy <= 1; ++dy) {
        if (!dx && !dy) continue;
        CGPoint point = CGPointMake(x + dx * radius, y + dy * radius);
        NSInteger px = lround(point.x * scale), py = lround(point.y * scale);
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        const uint8_t *rgb = pixels + (py * width + px) * 4;
        double luma = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255.0;
        // A black snapshot in a video region can be the omitted player plane.
        if (luma < 0.06 && !checkedVideoLayer) {
          videoLayer = KnockVisiblePlayerLayer(window.layer, CGPointMake(x, y));
          checkedVideoLayer = YES;
        }
        NSNumber *video = luma < 0.06 && videoLayer
          ? [self videoInkAtPoint:point layer:videoLayer window:window used:used] : nil;
        [samples addObject:video ?: @(luma)];
      }
      [samples sortUsingSelector:@selector(compare:)];
      [values addObject:samples.count ? samples[samples.count / 2] : NSNull.null];
    }
    for (AVPlayerItem *item in self->_outputs.keyEnumerator.allObjects) {
      if ([used containsObject:item]) continue;
      [item removeOutput:[self->_outputs objectForKey:item].output];
      [self->_outputs removeObjectForKey:item];
    }
    CGContextRelease(context);
    resolve(values);
  });
}
@end
