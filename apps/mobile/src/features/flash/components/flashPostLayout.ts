import { StyleSheet } from 'react-native';

export const flashPostLayout = StyleSheet.create({
  feedPost: { width: '100%', paddingTop: 0, paddingBottom: 28, gap: 0 },
  feedHeader: { minHeight: 56 },
  authorTarget: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, minWidth: 0 },
  feedFooter: { paddingHorizontal: 12 },
  timestamp: { marginTop: 4 },
  captionAuthor: { fontWeight: '800' },
  commentsLink: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  contentPad: { paddingHorizontal: 12, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 40, gap: 10 },
  headerMeta: { flex: 1, gap: 2, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  authorName: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  feedAuthorName: { fontWeight: '800', fontSize: 16 },
  metaText: { fontSize: 13 },
  seeMore: { fontWeight: '600' },
});
