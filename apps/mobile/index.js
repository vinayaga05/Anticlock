/**
 * @format
 */
import 'react-native-gesture-handler';
import { AppRegistry } from 'react-native';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import App from './App';
import { name as appName } from './app.json';

// Android displays FCM notification payloads in the system tray.
try {
  setBackgroundMessageHandler(getMessaging(), async () => {});
} catch {
  // Local builds can omit Firebase configuration.
}

AppRegistry.registerComponent(appName, () => App);
