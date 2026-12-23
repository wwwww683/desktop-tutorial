/* 成绩与绩点：口径与 app/js/store.js 的 scoreLevel / coursePoint / gradeStats 逐条对齐。
   注意这里有两套判定，看起来重复，但 Web 版就是这样：
     - scoreLevel 决定「不及格 / 等级制 / 及格」用于 failed / textOnly / earned；
     - coursePoint 决定绩点，两者对 "D"、"E" 的处理并不同（D 算挂科但有 1.0 绩点，
       E 算等级制字符但有 0 绩点）。要改这里，先改 store.js，再跑 native/test/parity.mjs。 */
#include "xju_core.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { LV_TEXT = 0, LV_FAIL = 1, LV_PASS = 2, LV_GOOD = 3, LV_EXCELLENT = 4 };

static double round2(double v) { return floor(v * 100.0 + 0.5) / 100.0; }
static double round1(double v) { return floor(v * 10.0 + 0.5) / 10.0; }

static char *trim(char *s) {
  char *e;
  while (*s == ' ' || *s == '\t' || *s == '\r' || *s == '\n') s++;
  e = s + strlen(s);
  while (e > s && (e[-1] == ' ' || e[-1] == '\t' || e[-1] == '\r' || e[-1] == '\n')) e--;
  *e = '\0';
  return s;
}

static int contains(const char *s, const char *needle) { return strstr(s, needle) != NULL; }

static int starts(const char *s, const char *prefix) {
  size_t n = strlen(prefix);
  return strncmp(s, prefix, n) == 0;
}

static int lower(int c) { return (c >= 'A' && c <= 'Z') ? c - 'A' + 'a' : c; }

static int eq_ci(const char *a, const char *b) {
  while (*a && *b) {
    if (lower((unsigned char)*a) != lower((unsigned char)*b)) return 0;
    a++;
    b++;
  }
  return *a == '\0' && *b == '\0';
}

static int contains_ci(const char *s, const char *needle) {
  size_t n = strlen(needle);
  const char *p;
  if (n == 0) return 1;
  for (p = s; *p; p++) {
    size_t i = 0;
    while (i < n && p[i] && lower((unsigned char)p[i]) == lower((unsigned char)needle[i])) i++;
    if (i == n) return 1;
  }
  return 0;
}

double xju_course_point(double score) {
  double t;
  if (!(score >= 60.0)) return 0.0;      /* 含 NaN：一律 0 */
  t = (score - 50.0) / 10.0;
  if (t < 1.0) return 0.0;
  if (t > 5.0) t = 5.0;
  return round2(t);
}

/* 对齐 scoreLevel 的文本分支（区分大小写，顺序不能换） */
int xju_score_level(const char *label) {
  char buf[64];
  char *s;
  if (!label) return LV_TEXT;
  snprintf(buf, sizeof(buf), "%s", label);
  s = trim(buf);
  if (!*s) return LV_TEXT;
  if (contains(s, "不及格") || contains(s, "不合格") || contains(s, "未通过") ||
      contains(s, "缺考") || contains(s, "旷考") || contains(s, "作弊") ||
      eq_ci(s, "D") || eq_ci(s, "F"))
    return LV_FAIL;
  if (contains(s, "优") || starts(s, "A")) return LV_EXCELLENT;
  if (contains(s, "良") || starts(s, "B")) return LV_GOOD;
  if (contains(s, "中") || starts(s, "C") || contains(s, "及格") ||
      contains(s, "合格") || contains(s, "通过"))
    return LV_PASS;
  return LV_TEXT;
}

/* 对齐 coursePoint 的文本分支（大小写不敏感）。识别不了返回 0、*ok = 0 */
double xju_point_from_label(const char *label, int *ok) {
  char buf[64];
  char *s;
  if (ok) *ok = 0;
  if (!label) return 0.0;
  snprintf(buf, sizeof(buf), "%s", label);
  s = trim(buf);
  if (!*s) return 0.0;
  if (contains_ci(s, "不及格") || contains_ci(s, "不合格") || contains_ci(s, "未通过") ||
      contains_ci(s, "缺考") || contains_ci(s, "旷考") || contains_ci(s, "作弊") ||
      eq_ci(s, "E") || eq_ci(s, "F")) {
    if (ok) *ok = 1;
    return 0.0;
  }
  if (contains_ci(s, "优") || eq_ci(s, "A")) { if (ok) *ok = 1; return 4.0; }
  if (contains_ci(s, "良") || eq_ci(s, "B")) { if (ok) *ok = 1; return 3.0; }
  if (contains_ci(s, "中") || eq_ci(s, "C")) { if (ok) *ok = 1; return 2.0; }
  if (contains_ci(s, "合格") || contains_ci(s, "及格") || contains_ci(s, "通过") ||
      eq_ci(s, "D")) {
    if (ok) *ok = 1;
    return 1.0;
  }
  return 0.0;
}

static int level_of_score(double score) {
  if (score >= 90.0) return LV_EXCELLENT;
  if (score >= 80.0) return LV_GOOD;
  if (score >= 60.0) return LV_PASS;
  return LV_FAIL;
}

/* 把 UTF-8 串按字节拷进定长缓冲，不切断多字节字符 */
static void copy_utf8(char *dst, size_t dstsz, const char *src) {
  size_t n, cut;
  if (dstsz == 0) return;
  if (!src) { dst[0] = '\0'; return; }
  n = strlen(src);
  if (n >= dstsz) {
    cut = dstsz - 1;
    while (cut > 0 && ((unsigned char)src[cut] & 0xC0) == 0x80) cut--;
    n = cut;
  }
  memcpy(dst, src, n);
  dst[n] = '\0';
}

static int parse_score_node(const xju_json *node, double *score, int *numeric,
                            char *label, size_t labelsz) {
  if (!node) return -1;
  if (xju_json_type_of(node) == XJU_JSON_NUM) {
    *score = xju_json_num(node, 0);
    *numeric = 1;
    return 0;
  }
  if (xju_json_type_of(node) == XJU_JSON_STR) {
    const char *s = xju_json_str(node, "");
    char buf[64];
    char *end = NULL;
    double n;
    snprintf(buf, sizeof(buf), "%s", s);
    n = strtod(trim(buf), &end);
    if (end && end != buf && *end == '\0' && n > 0) {
      *score = n;
      *numeric = 1;
      return 0;
    }
    *numeric = 0;
    copy_utf8(label, labelsz, s);
    return 0;
  }
  return -1;
}

int xju_courses_from_json(const char *json, xju_courses *out, char *err, size_t errsz) {
  xju_json *root;
  const xju_json *arr;
  int n, i;
  out->items = NULL;
  out->count = 0;
  root = xju_json_parse(json, err, errsz);
  if (!root) return -1;
  arr = (xju_json_type_of(root) == XJU_JSON_OBJ) ? xju_json_get(root, "grades") : root;
  if (!arr || xju_json_type_of(arr) != XJU_JSON_ARR) {
    if (err && errsz) snprintf(err, errsz, "根对象里没有 grades 数组");
    xju_json_free(root);
    return -1;
  }
  n = xju_json_len(arr);
  if (n == 0) {
    xju_json_free(root);
    return 0;
  }
  out->items = (xju_course *)calloc((size_t)n, sizeof(xju_course));
  if (!out->items) {
    if (err && errsz) snprintf(err, errsz, "内存不足");
    xju_json_free(root);
    return -1;
  }
  for (i = 0; i < n; i++) {
    const xju_json *it = xju_json_at(arr, i);
    xju_course *c = &out->items[out->count];
    const xju_json *name, *credit, *score, *point;
    char label[64];
    int numeric = 0;
    if (xju_json_type_of(it) != XJU_JSON_OBJ) continue;
    name = xju_json_get(it, "name");
    if (!name) name = xju_json_get(it, "course");
    if (!name) name = xju_json_get(it, "title");
    credit = xju_json_get(it, "credit");
    if (!credit) credit = xju_json_get(it, "credits");
    score = xju_json_get(it, "score");
    if (!score) score = xju_json_get(it, "grade");
    point = xju_json_get(it, "point");
    copy_utf8(c->name, sizeof(c->name), xju_json_str(name, "未命名课程"));
    c->credit = xju_json_num(credit, 0);
    if (c->credit < 0) c->credit = 0;
    label[0] = '\0';
    c->numeric = 0;
    c->has_point = 0;
    c->point = 0.0;
    c->level = LV_TEXT;
    if (parse_score_node(score, &c->score, &numeric, label, sizeof(label)) == 0) {
      if (numeric) {
        c->numeric = 1;
        c->level = level_of_score(c->score);
        c->point = xju_course_point(c->score);
        c->has_point = 1;
      } else {
        int ok = 0;
        double lp = xju_point_from_label(label, &ok);
        c->level = xju_score_level(label);
        if (ok) {
          c->point = lp;
          c->has_point = 1;
        }
      }
    }
    /* 教务系统给了 point 就用原值（与 Web 版 gradeStats 的优先级一致） */
    if (xju_json_type_of(point) == XJU_JSON_NUM) {
      c->point = xju_json_num(point, c->point);
      c->has_point = 1;
    }
    out->count++;
  }
  xju_json_free(root);
  return 0;
}

void xju_courses_free(xju_courses *c) {
  if (!c) return;
  free(c->items);
  c->items = NULL;
  c->count = 0;
}

void xju_courses_resolve_points(xju_courses *courses) {
  int i;
  if (!courses) return;
  for (i = 0; i < courses->count; i++) {
    xju_course *c = &courses->items[i];
    if (c->numeric) {
      c->point = xju_course_point(c->score);
      c->has_point = 1;
      c->level = level_of_score(c->score);
    }
  }
}

int xju_grade_stats(const xju_courses *courses, xju_stats *out) {
  int i;
  double sum_score_credit = 0.0, sum_credit_numeric = 0.0;
  memset(out, 0, sizeof(*out));
  if (!courses || courses->count <= 0) return -1;
  out->count = courses->count;
  for (i = 0; i < courses->count; i++) {
    const xju_course *c = &courses->items[i];
    out->credits += c->credit;
    if (c->numeric) {
      out->numeric_count++;
      if (c->credit > 0) {
        sum_score_credit += c->score * c->credit;
        sum_credit_numeric += c->credit;
      }
      if (c->level == LV_FAIL) out->failed++;
      else if (c->credit > 0) out->earned += c->credit;
    } else {
      if (c->level == LV_FAIL) out->failed++;
      else if (c->level == LV_TEXT) out->text_only++;
      else if (c->credit > 0) out->earned += c->credit;
    }
    if (c->has_point && c->credit > 0) {
      out->point_sum += c->point * c->credit;
      out->point_credit += c->credit;
    }
  }
  out->weighted = sum_credit_numeric > 0 ? round1(sum_score_credit / sum_credit_numeric) : 0.0;
  out->gpa = out->point_credit > 0 ? round2(out->point_sum / out->point_credit) : 0.0;
  out->point_sum = round2(out->point_sum);
  out->point_credit = round1(out->point_credit);
  out->credits = round1(out->credits);
  out->earned = round1(out->earned);
  out->numeric_credit = round1(sum_credit_numeric);
  return 0;
}