/* 命令行入口：验证核心逻辑（自测 / 算一份成绩 / 基准）。
   用法：
     xju_core selftest
     xju_core gpa <grades.json>
     xju_core bench [迭代次数]
*/
#include "xju_core.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int g_pass = 0;
static int g_fail = 0;

static void check(int cond, const char *what) {
  if (cond) {
    g_pass++;
  } else {
    g_fail++;
    printf("  FAIL  %s\n", what);
  }
}

static void check_near(double got, double want, double eps, const char *what) {
  if (fabs(got - want) <= eps) {
    g_pass++;
  } else {
    g_fail++;
    printf("  FAIL  %s (got %.4f, want %.4f)\n", what, got, want);
  }
}

static char *read_file(const char *path, long *len_out) {
  FILE *f = fopen(path, "rb");
  long len;
  char *buf;
  if (!f) return NULL;
  fseek(f, 0, SEEK_END);
  len = ftell(f);
  fseek(f, 0, SEEK_SET);
  if (len < 0) { fclose(f); return NULL; }
  buf = (char *)malloc((size_t)len + 1);
  if (!buf) { fclose(f); return NULL; }
  if (fread(buf, 1, (size_t)len, f) != (size_t)len) { free(buf); fclose(f); return NULL; }
  buf[len] = '\0';
  fclose(f);
  if (len_out) *len_out = len;
  return buf;
}

static void test_points(void) {
  static const double cases[][2] = {
    {100, 5.00}, {95, 4.50}, {92, 4.20}, {90, 4.00}, {88, 3.80}, {85, 3.50},
    {80, 3.00}, {75, 2.50}, {70, 2.00}, {65, 1.50}, {60, 1.00}, {59.9, 0.00},
    {59, 0.00}, {30, 0.00}, {0, 0.00}, {-5, 0.00}, {120, 5.00}
  };
  size_t i;
  printf("[1] 百分制 → 绩点：T=(成绩-50)/10，T<1 记 0\n");
  for (i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
    char label[64];
    snprintf(label, sizeof(label), "%.1f 分 → %.2f", cases[i][0], cases[i][1]);
    check_near(xju_course_point(cases[i][0]), cases[i][1], 1e-9, label);
  }
}

static void test_labels(void) {
  static const char *known[] = {"优", "优秀", "A", "良", "良好", "B", "中", "中等",
                                "C", "合格", "及格", "通过", "D", "不合格", "不及格", "未通过", "E"};
  static const double want[] = {4, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0};
  size_t i;
  int ok = 0;
  printf("[2] 等级制 → 绩点：按区间下限折算\n");
  for (i = 0; i < sizeof(known) / sizeof(known[0]); i++) {
    char label[64];
    double got = xju_point_from_label(known[i], &ok);
    snprintf(label, sizeof(label), "「%s」→ %.0f", known[i], want[i]);
    check_near(got, want[i], 1e-9, label);
    check(ok == 1, "已知等级应被识别");
  }
  check(xju_point_from_label("免修", &ok) == 0 && ok == 0, "未知标签标记为未识别");
}

static void test_json(void) {
  char err[128];
  xju_json *v;
  const xju_json *s;
  printf("[3] JSON 解析\n");
  v = xju_json_parse("{\"a\":[1,2.5,\"x\\\"y\\u0041\"],\"b\":true,\"c\":null}", err, sizeof(err));
  check(v != NULL, "解析嵌套结构");
  if (v) {
    check(xju_json_len(xju_json_get(v, "a")) == 3, "数组长度 3");
    check_near(xju_json_num(xju_json_at(xju_json_get(v, "a"), 1), -1), 2.5, 1e-9, "数组第 2 项数值");
    s = xju_json_at(xju_json_get(v, "a"), 2);
    check(strcmp(xju_json_str(s, ""), "x\"yA") == 0, "转义与 \\u 还原");
    check(xju_json_bool(xju_json_get(v, "b"), 0) == 1, "布尔 true");
    check(xju_json_type_of(xju_json_get(v, "c")) == XJU_JSON_NULL, "null 类型");
    xju_json_free(v);
  }
  check(xju_json_parse("{\"a\":", err, sizeof(err)) == NULL, "残缺 JSON 应失败");
  check(err[0] != '\0', "失败时给出 offset");
  check(xju_json_parse("{\"a\":1}trailing", err, sizeof(err)) == NULL, "多余字符应失败");
}

static void test_lanes(void) {
  xju_span spans[6];
  int lane[6] = {0}, lanes = 0;
  printf("[4] 重叠课程分道\n");
  /* 周一：1-3、2-4、3-5 → 第三条能复用第 1 条，共 2 道 */
  spans[0].day = 1; spans[0].start = 1; spans[0].end = 3;
  spans[1].day = 1; spans[1].start = 2; spans[1].end = 4;
  spans[2].day = 1; spans[2].start = 3; spans[2].end = 5;
  /* 周二：1-2、3-4 → 共用 1 道 */
  spans[3].day = 2; spans[3].start = 1; spans[3].end = 2;
  spans[4].day = 2; spans[4].start = 3; spans[4].end = 4;
  xju_assign_lanes(spans, 5, lane, &lanes);
  check(lanes == 2, "整天最多 2 道");
  check(lane[0] == 0 && lane[1] == 1 && lane[2] == 0, "三条课实际占 2 道");
  check(lane[3] == 0 && lane[4] == 0, "不重叠的课复同一道");
}

static void test_stats(const char *fixture) {
  char err[128];
  xju_courses courses;
  xju_stats st;
  printf("[5] 成绩汇总（与 Web 版同口径）\n");
  if (xju_courses_from_json(fixture, &courses, err, sizeof(err)) != 0) {
    g_fail++;
    printf("  FAIL  读取 fixture：%s\n", err);
    return;
  }
  check(courses.count == 5, "读到 5 门课");
  check(xju_grade_stats(&courses, &st) == 0, "汇总成功");
  check_near(courses.items[0].point, 3.80, 1e-9, "88 分 → 3.80");
  check_near(courses.items[1].point, 4.10, 1e-9, "91 分（字符串）→ 4.10");
  check_near(courses.items[4].point, 4.00, 1e-9, "「优秀」→ 4.00");
  check_near(st.credits, 16.0, 1e-9, "总学分 16");
  check_near(st.earned, 16.0, 1e-9, "已获学分 16（含合格的等级制，挂科不计）");
  check_near(st.weighted, 88.3, 1e-9, "加权平均 88.3（1 位小数）");
  check_near(st.gpa, 3.85, 1e-9, "学业绩点 3.85");
  check_near(st.point_sum, 61.60, 1e-9, "学分绩点合计 61.60");
  check(st.numeric_count == 4, "4 门百分制");
  check(st.failed == 0, "无挂科");
  check(st.text_only == 0, "无未识别成绩");
  xju_courses_free(&courses);
}

static int cmd_gpa(const char *path, int as_json) {
  char *text = read_file(path, NULL);
  char err[128];
  xju_courses courses;
  xju_stats st;
  int i;
  if (!text) {
    fprintf(stderr, "读不到文件：%s\n", path);
    return 2;
  }
  if (xju_courses_from_json(text, &courses, err, sizeof(err)) != 0) {
    fprintf(stderr, "解析失败：%s\n", err);
    free(text);
    return 2;
  }
  free(text);
  if (xju_grade_stats(&courses, &st) != 0) {
    if (as_json) printf("{\"ok\":false,\"error\":\"no grades\"}\n");
    else printf("没有可统计的成绩。\n");
    xju_courses_free(&courses);
    return 1;
  }
  if (as_json) {
    printf("{\"ok\":true,\"count\":%d,\"numeric\":%d,\"failed\":%d,\"textOnly\":%d,"
           "\"credits\":%.1f,\"earned\":%.1f,\"weighted\":",
           st.count, st.numeric_count, st.failed, st.text_only, st.credits, st.earned);
    if (st.numeric_credit > 0) printf("%.1f", st.weighted);
    else printf("null");
    printf(",\"gpa\":");
    if (st.point_credit > 0) printf("%.2f", st.gpa);
    else printf("null");
    printf(",\"pointSum\":%.2f,\"pointCredit\":%.1f,\"points\":[", st.point_sum, st.point_credit);
    for (i = 0; i < courses.count; i++) {
      const xju_course *c = &courses.items[i];
      if (i) printf(",");
      if (c->has_point) printf("%.2f", c->point);
      else printf("null");
    }
    printf("]}\n");
    xju_courses_free(&courses);
    return 0;
  }
  printf("学业绩点   %.2f\n", st.gpa);
  printf("已获学分   %.1f / %.1f\n", st.earned, st.credits);
  printf("加权平均分 %.1f（%d 门百分制）\n", st.weighted, st.numeric_count);
  printf("学分绩点   %.2f ÷ %.1f 学分\n", st.point_sum, st.point_credit);
  printf("逐门：\n");
  for (i = 0; i < courses.count; i++) {
    const xju_course *c = &courses.items[i];
    if (c->numeric) printf("  %-24s %5.1f 分  %.1f 学分  绩点 %.2f\n", c->name, c->score, c->credit, c->point);
    else            printf("  %-24s 等级制        %.1f 学分  绩点 %.2f\n", c->name, c->credit, c->point);
  }
  xju_courses_free(&courses);
  return 0;
}

static int cmd_bench(int iterations) {
  clock_t t0, t1;
  volatile double sink = 0.0;
  int i;
  if (iterations <= 0) iterations = 2000000;
  printf("基准：%d 次 course_point + %d 次 5 门课汇总\n", iterations, iterations / 10);
  {
    /* 打散的分数表，避免被编译器折叠或整段优化掉 */
    double inputs[1024];
    unsigned seed = 12345u;
    for (i = 0; i < 1024; i++) {
      seed = seed * 1103515245u + 12345u;
      inputs[i] = (double)((seed >> 16) % 12000) / 100.0;
    }
    t0 = clock();
    for (i = 0; i < iterations; i++) sink += xju_course_point(inputs[i & 1023]);
    t1 = clock();
  }
  printf("  course_point   %8.1f ns/次（%.0f ms 合计）\n",
         (double)(t1 - t0) * 1e9 / (double)CLOCKS_PER_SEC / (double)iterations,
         (double)(t1 - t0) * 1000.0 / (double)CLOCKS_PER_SEC);
  {
    xju_course items[5];
    xju_courses courses;
    xju_stats st;
    int rounds = iterations / 10;
    memset(items, 0, sizeof(items));
    items[0].credit = 6; items[0].score = 88; items[0].numeric = 1;
    items[1].credit = 4; items[1].score = 91; items[1].numeric = 1;
    items[2].credit = 3; items[2].score = 84; items[2].numeric = 1;
    items[3].credit = 1; items[3].score = 92; items[3].numeric = 1;
    items[4].credit = 2; items[4].score = 0;  items[4].numeric = 0;
    courses.items = items;
    courses.count = 5;
    t0 = clock();
    for (i = 0; i < rounds; i++) {
      xju_courses_resolve_points(&courses);
      if (xju_grade_stats(&courses, &st) == 0) sink += st.gpa;
    }
    t1 = clock();
    printf("  5 门课汇总     %8.1f ns/次（%.0f ms 合计）\n",
           (double)(t1 - t0) * 1e9 / (double)CLOCKS_PER_SEC / (double)rounds,
           (double)(t1 - t0) * 1000.0 / (double)CLOCKS_PER_SEC);
  }
  printf("  （防止优化掉：%.1f）\n", (double)sink);
  return 0;
}

int main(int argc, char **argv) {
  const char *cmd = argc > 1 ? argv[1] : "selftest";
  printf("xju_core %s\n", XJU_CORE_VERSION);
  if (strcmp(cmd, "gpa") == 0) {
    if (argc < 3) { fprintf(stderr, "用法：xju_core gpa <grades.json> [--json]\n"); return 2; }
    return cmd_gpa(argv[2], argc > 3 && strcmp(argv[3], "--json") == 0);
  }
  if (strcmp(cmd, "bench") == 0) return cmd_bench(argc > 2 ? atoi(argv[2]) : 0);

  test_points();
  test_labels();
  test_json();
  test_lanes();
  {
    static const char *fixture =
      "{\"grades\":["
      "{\"name\":\"高等数学（A）1\",\"credit\":6,\"score\":88},"
      "{\"name\":\"大学英语\",\"credit\":4,\"score\":\"91\"},"
      "{\"name\":\"无机化学\",\"credit\":3,\"score\":84},"
      "{\"name\":\"体育\",\"credit\":1,\"score\":92},"
      "{\"name\":\"中国近现代史纲要\",\"credit\":2,\"score\":\"优秀\"}]}";
    test_stats(fixture);
  }
  printf("\n结果：%d 通过 / %d 失败\n", g_pass, g_fail);
  return g_fail == 0 ? 0 : 1;
}