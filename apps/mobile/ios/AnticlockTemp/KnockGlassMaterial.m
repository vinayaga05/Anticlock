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
