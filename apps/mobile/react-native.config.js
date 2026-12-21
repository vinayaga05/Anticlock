module.exports = {
  dependencies: {
    '@react-native-firebase/crashlytics': {
      // Xcode runs symbol upload after selecting the plist for this configuration.
      platforms: { ios: { scriptPhases: [] } },
    },
  },
};
