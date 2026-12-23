/* 周课表排版：同一天里时间重叠的课要并排。等价于区间图的贪心着色。 */
#include "xju_core.h"

#include <stdlib.h>

#define XJU_MAX_LANES 32

typedef struct {
  int idx;
  int day;
  int start;
  int end;
} span_item;

static int cmp_span(const void *pa, const void *pb) {
  const span_item *a = (const span_item *)pa;
  const span_item *b = (const span_item *)pb;
  if (a->day != b->day) return a->day - b->day;
  if (a->start != b->start) return a->start - b->start;
  if (a->end != b->end) return a->end - b->end;
  return a->idx - b->idx;
}

void xju_assign_lanes(const xju_span *spans, int n, int *lane, int *lanes_out) {
  span_item *items;
  int i, max_lanes = 0, lanes = 0;
  int lane_end[XJU_MAX_LANES];
  int last_day = -999999;

  if (lanes_out) *lanes_out = 0;
  if (!spans || n <= 0 || !lane) return;

  items = (span_item *)malloc(sizeof(span_item) * (size_t)n);
  if (!items) return;
  for (i = 0; i < n; i++) {
    items[i].idx = i;
    items[i].day = spans[i].day;
    items[i].start = spans[i].start;
    items[i].end = spans[i].end > spans[i].start ? spans[i].end : spans[i].start + 1;
  }
  qsort(items, (size_t)n, sizeof(span_item), cmp_span);

  for (i = 0; i < XJU_MAX_LANES; i++) lane_end[i] = 0;
  for (i = 0; i < n; i++) {
    int l, placed = -1;
    if (items[i].day != last_day) {
      int k;
      for (k = 0; k < XJU_MAX_LANES; k++) lane_end[k] = 0;
      lanes = 0;
      last_day = items[i].day;
    }
    for (l = 0; l < lanes; l++) {
      if (lane_end[l] <= items[i].start) { placed = l; break; }
    }
    if (placed < 0) {
      if (lanes >= XJU_MAX_LANES) placed = XJU_MAX_LANES - 1;
      else placed = lanes++;
    }
    lane_end[placed] = items[i].end;
    lane[items[i].idx] = placed;
    if (lanes > max_lanes) max_lanes = lanes;
  }
  free(items);
  if (lanes_out) *lanes_out = max_lanes;
}