/**
 * @format
 */
import 'react-native-gesture-handler';
import { AppRegistry } from 'react-native';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import App from './App';
import { name as appName } from './app.json';
import { installCrashTelemetry } from './src/shared/analytics';

// Android displays FCM notification payloads in the system tray.
try {
  setBackgroundMessageHandler(getMessaging(), async () => {});
} catch {
  // Local builds can omit Firebase configuration.
}

installCrashTelemetry();
AppRegistry.registerComponent(appName, () => App);
