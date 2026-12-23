/* ==========================================================================
   新大课表 · XJU Schedule — 核心逻辑 C 实现
   xju_core.h — 对外接口：JSON、成绩/绩点、ICS

   设计约束（与 Web 版 store.js 保持同一口径）：
   1. 绩点 T =（成绩 - 50）/ 10，T < 1 时取 0（新疆大学《学籍管理规定》第二十六条）
   2. 学业绩点 S = Σ(学分 × T) / Σ学分
   3. 等级制没有百分数，按区间下限折算：优 4.0 / 良 3.0 / 中 2.0 / 合格 1.0 / 不合格 0
   4. 加权平均分只算百分制课程；已获学分只算及格且非等级制的课程
   5. 所有函数不 malloc 隐藏状态，调用方负责 free；错误通过 err/errsz 回传
   ========================================================================== */
#ifndef XJU_CORE_H
#define XJU_CORE_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ---------- 极简 JSON（只做本 App 需要的那部分：对象/数组/字符串/数字/布尔/null） ---------- */
typedef enum {
  XJU_JSON_NULL = 0,
  XJU_JSON_BOOL,
  XJU_JSON_NUM,
  XJU_JSON_STR,
  XJU_JSON_ARR,
  XJU_JSON_OBJ
} xju_json_type;

typedef struct xju_json xju_json;

/* 解析失败返回 NULL，err 里放 "<offset> 描述" */
xju_json *xju_json_parse(const char *text, char *err, size_t errsz);
void xju_json_free(xju_json *v);
xju_json_type xju_json_type_of(const xju_json *v);
const xju_json *xju_json_get(const xju_json *obj, const char *key);
int xju_json_len(const xju_json *v);
const xju_json *xju_json_at(const xju_json *v, int index);
double xju_json_num(const xju_json *v, double fallback);
const char *xju_json_str(const xju_json *v, const char *fallback);
int xju_json_bool(const xju_json *v, int fallback);

/* ---------- 成绩与绩点 ---------- */
/* 百分制 → 绩点；不足 60 记 0；上限 5.00；保留两位（与 store.js 的 coursePoint 一致） */
double xju_course_point(double score);

/* 等级制文本 → 绩点。识别不了返回 0（*ok = 0） */
double xju_point_from_label(const char *label, int *ok);

typedef struct {
  char name[96];
  double credit;
  double score;
  int numeric;        /* 1 = 百分制；0 = 等级制/通过制 */
  int has_point;      /* 0 = 这条成绩不参与绩点（缺分数或无法识别的等级） */
  double point;
  int level;          /* 0 text / 1 fail / 2 pass / 3 good / 4 excellent，见 xju_score_level */
} xju_course;

typedef struct {
  int count;          /* 全部课程数 */
  int numeric_count;  /* 百分制课程数 */
  int failed;         /* 不及格 / 不合格门数 */
  int text_only;      /* 缺分数或认不出等级、不参与统计的门数 */
  double credits;     /* 全部学分（含等级制） */
  double earned;      /* 已获学分：及格（含能算绩点的等级制），不含挂科与未识别 */
  double weighted;    /* 加权平均分：Σ(分数×学分)/Σ学分，只算百分制，1 位小数 */
  double numeric_credit; /* Σ学分（参与加权平均分的百分制课程） */
  double gpa;         /* 学业绩点：Σ(绩点×学分)/Σ学分，含等级制折算 */
  double point_sum;   /* Σ(绩点×学分) */
  double point_credit;/* Σ学分（参与绩点计算的全部） */
} xju_stats;

typedef struct {
  xju_course *items;
  int count;
} xju_courses;

/* 从 App 导出的 JSON（{"grades":[{...}]}）读出课程。返回 0 成功，-1 失败 */
int xju_courses_from_json(const char *json, xju_courses *out, char *err, size_t errsz);
void xju_courses_free(xju_courses *c);

/* 汇总。grades 为空时返回 -1（对应 Web 版的 null 分支） */
int xju_grade_stats(const xju_courses *courses, xju_stats *out);
/* 同上，但先算每门课的 point */
void xju_courses_resolve_points(xju_courses *courses);

/* ---------- 周课表排版：重叠课程分道 ---------- */
/* 对应 app.js 里 renderTimetable 的 lanes 计算：同一列里时间重叠的课要并排。
   spans[i] = {day, start, end}，start/end 是第几节（1 起）。
   输出 lane[i] = 第 i 门课占第几条道（0 起），*lanes_out = 该列总道数。 */
typedef struct { int day; int start; int end; } xju_span;
void xju_assign_lanes(const xju_span *spans, int n, int *lane, int *lanes_out);

/* ---------- 版本 ---------- */
#define XJU_CORE_VERSION "2.0.0"

#ifdef __cplusplus
}
#endif

#endif /* XJU_CORE_H */