import React, { useSyncExternalStore } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  getTelemetryPreferences, isStagingBuild, setTelemetryPreference,
  subscribeTelemetryPreferences, triggerStagingCrash,
} from '.';

export function TelemetrySettings() {
  const theme = useTheme();
  const preferences = useSyncExternalStore(subscribeTelemetryPreferences, getTelemetryPreferences);
  const confirmCrash = (kind: 'native' | 'javascript') => {
    Alert.alert('Test Crashlytics', 'Knock will close. Reopen it to upload the test report.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Crash app', style: 'destructive', onPress: () => triggerStagingCrash(kind) },
    ]);
  };
  return (
    <View style={styles.section}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>Usage analytics</Text>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            Share app usage and verified purchase events to help improve Knock.
          </Text>
        </View>
        <Switch accessibilityLabel="Usage analytics" value={preferences.analytics}
          onValueChange={value => setTelemetryPreference('analytics', value)} />
      </View>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>Crash reports</Text>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            Share diagnostic reports when Knock encounters an error.
          </Text>
        </View>
        <Switch accessibilityLabel="Crash reports" value={preferences.crashReports}
          onValueChange={value => setTelemetryPreference('crashReports', value)} />
      </View>
      {isStagingBuild && preferences.crashReports ? <>
        <Button title="Send a staging native test crash" variant="secondary" onPress={() => confirmCrash('native')} />
        <Button title="Send a staging JavaScript test crash" variant="secondary" onPress={() => confirmCrash('javascript')} />
      </> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1 },
});
