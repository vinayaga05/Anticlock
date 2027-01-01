import React, { useRef, useState } from 'react';
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { palette } from '@/shared/theme/colors';
import { normalizeJobListing } from '../jobsApi';
import { useJobActivity } from '../jobsActivity';

export function JobDetailsScreen() {
  const theme = useTheme();
  const navigation = useNavigation();
  const route = useRoute<RouteProp<RootStackParamList, 'JobDetails'>>();
  const job = normalizeJobListing(route.params?.job);
  const activity = useJobActivity();
  const launching = useRef(false);
  const [opening, setOpening] = useState(false);
  const saved = activity.entries.some(
    entry => entry.job.url === job?.url && entry.saved,
  );
  const { colors, typography } = theme;

  const openListing = async (trackApplication: boolean) => {
    if (!job || launching.current) return;
    launching.current = true;
    setOpening(true);
    try {
      await Linking.openURL(job.url);
    } catch {
      Alert.alert(
        'Couldn’t open this listing',
        'Try opening the posting again.',
      );
      return;
    } finally {
      launching.current = false;
      setOpening(false);
    }
    if (trackApplication && activity.enabled) {
      try {
        activity.update(job, 'open');
      } catch {
        Alert.alert(
          'Couldn’t save job activity',
          'The posting opened on Shine.',
        );
      }
    }
  };

  const facts: { label: string; value?: string; icon: IconName }[] = job
    ? [
        { label: 'Salary range', value: job.salary, icon: 'indian-rupee' },
        { label: 'Employment', value: job.type, icon: 'briefcase' },
      ]
    : [];
  const visibleFacts = facts.filter(fact => fact.value);

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <View style={styles.header}>
        <Button
          variant="icon"
          icon="back"
          accessibilityLabel="Back"
          onPress={navigation.goBack}
        />
        <Text
          accessibilityRole="header"
          style={[
            typography.title,
            styles.heading,
            { color: colors.textPrimary },
          ]}
        >
          Job details
        </Text>
      </View>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {job ? (
          <>
            <View style={styles.identity}>
              <View
                style={styles.companyBadge}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Text style={[typography.display, styles.badgeText]}>
                  {Array.from(job.company)[0]?.toUpperCase()}
                </Text>
              </View>
              <Text
                accessibilityRole="header"
                style={[typography.display, { color: colors.textPrimary }]}
              >
                {job.title}
              </Text>
              <Text
                style={[typography.section, { color: colors.textSecondary }]}
              >
                {job.company}
              </Text>
              {!!(job.location || job.mode) && (
                <View style={styles.location}>
                  <AppIcon name="location" size={17} color={colors.primary} />
                  <Text
                    style={[
                      typography.bodySmall,
                      styles.heading,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {[job.location, job.mode].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              )}
            </View>

            {visibleFacts.length > 0 && (
              <View
                style={[styles.facts, { backgroundColor: colors.primarySoft }]}
              >
                {visibleFacts.map(({ label, value, icon }) => (
                  <View key={label} style={styles.fact}>
                    <AppIcon name={icon} size={17} color={colors.primary} />
                    <View style={styles.factCopy}>
                      <Text
                        style={[
                          typography.caption,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {label}
                      </Text>
                      <Text
                        style={[
                          typography.bodyBold,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {value}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.section}>
              <Text
                accessibilityRole="header"
                style={[typography.section, { color: colors.textPrimary }]}
              >
                About the role
              </Text>
              {job.description ? (
                <Text
                  style={[typography.body, { color: colors.textSecondary }]}
                >
                  {job.description}
                </Text>
              ) : (
                <Text
                  accessibilityRole="link"
                  onPress={() => openListing(false)}
                  style={[typography.bodyBold, { color: colors.textPrimary }]}
                >
                  Read the full posting on Shine
                </Text>
              )}
            </View>

            {!!job.experience && (
              <View style={styles.section}>
                <Text
                  accessibilityRole="header"
                  style={[typography.section, { color: colors.textPrimary }]}
                >
                  Experience
                </Text>
                <Text
                  style={[typography.body, { color: colors.textSecondary }]}
                >
                  {job.experience}
                </Text>
              </View>
            )}

            {job.skills.length > 0 && (
              <View style={styles.section}>
                <Text
                  accessibilityRole="header"
                  style={[typography.section, { color: colors.textPrimary }]}
                >
                  Skills
                </Text>
                <View style={styles.skills}>
                  {job.skills.map(skill => (
                    <Text
                      key={skill}
                      style={[
                        typography.bodySmall,
                        styles.skill,
                        {
                          backgroundColor: colors.surfaceSecondary,
                          color: colors.textPrimary,
                        },
                      ]}
                    >
                      {skill}
                    </Text>
                  ))}
                </View>
              </View>
            )}
          </>
        ) : (
          <DirectoryFeedback
            kind="error"
            title="This listing couldn’t be opened"
          />
        )}
      </ScrollView>
      {job && (
        <View
          style={[
            styles.footer,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[typography.caption, { color: colors.textSecondary }]}>
            Apply on the original Shine listing.
          </Text>
          <View style={styles.footerActions}>
            {activity.enabled && (
              <Button
                variant="icon"
                icon={saved ? 'check' : 'bookmark'}
                accessibilityLabel={saved ? 'Remove saved job' : 'Save job'}
                style={styles.saveButton}
                onPress={() => activity.update(job, 'save')}
              />
            )}
            <View style={styles.applyButton}>
              <Button
                title="Apply now"
                icon="arrow-right"
                iconPosition="right"
                foregroundColor={palette.white}
                loading={opening}
                onPress={() => openListing(true)}
              />
            </View>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  heading: { flex: 1 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    gap: 22,
  },
  identity: { gap: 8 },
  companyBadge: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: palette.navy,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  badgeText: { color: palette.white },
  location: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 5,
  },
  facts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderRadius: 16,
    padding: 12,
    gap: 12,
  },
  fact: {
    flexDirection: 'row',
    flex: 1,
    minWidth: 126,
    alignItems: 'flex-start',
    gap: 8,
  },
  factCopy: { flex: 1, gap: 2 },
  section: { gap: 6 },
  skills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  skill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingVertical: 10,
    gap: 7,
  },
  footerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  saveButton: { minHeight: 54, width: 54 },
  applyButton: { flex: 1 },
});
