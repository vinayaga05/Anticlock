import { mainTabDragPosition, resolveMainTabSwipe } from './mainTabPaging';

const width = 400;
const lastTab = 6;

describe('main tab drag position', () => {
  it('tracks the finger in both directions throughout a drag', () => {
    expect(mainTabDragPosition(2, lastTab, -160, width)).toBeCloseTo(2.4);
    expect(mainTabDragPosition(2, lastTab, 75, width)).toBeCloseTo(1.8125);
  });

  it('keeps both ends of the pager and the adjacent page in bounds', () => {
    expect(mainTabDragPosition(0, lastTab, 180, width)).toBe(0);
    expect(mainTabDragPosition(lastTab, lastTab, -180, width)).toBe(lastTab);
    expect(mainTabDragPosition(2, lastTab, -900, width)).toBe(3);
    expect(mainTabDragPosition(2, lastTab, 900, width)).toBe(1);
  });

  it('holds its position until the page width is measured', () => {
    expect(mainTabDragPosition(2, lastTab, -200, 0)).toBe(2);
  });
});

describe('main tab swipe release', () => {
  it('snaps back after a short drag or a flick in the opposite direction', () => {
    expect(resolveMainTabSwipe(2, lastTab, -90, -300, width)).toBe(2);
    expect(resolveMainTabSwipe(2, lastTab, -60, 1_100, width)).toBe(2);
  });

  it('lets a long drag or a deliberate flick select the adjacent tab', () => {
    expect(resolveMainTabSwipe(2, lastTab, -145, 0, width)).toBe(3);
    expect(resolveMainTabSwipe(2, lastTab, 46, 800, width)).toBe(1);
    expect(resolveMainTabSwipe(2, lastTab, -46, -800, width)).toBe(3);
  });

  it('ignores a large velocity sample with little displacement', () => {
    expect(resolveMainTabSwipe(2, lastTab, 10, 2_000, width)).toBe(2);
  });

  it('moves at most one tab and stays inside the app tab range', () => {
    expect(resolveMainTabSwipe(0, lastTab, 180, 1_000, width)).toBe(0);
    expect(resolveMainTabSwipe(lastTab, lastTab, -180, -1_000, width)).toBe(lastTab);
    expect(resolveMainTabSwipe(2, lastTab, -950, -3_000, width)).toBe(3);
    expect(resolveMainTabSwipe(2, lastTab, 950, 3_000, width)).toBe(1);
  });

  it('stays on the selected tab before layout has reported a width', () => {
    expect(resolveMainTabSwipe(2, lastTab, -200, -1_000, 0)).toBe(2);
  });
});
