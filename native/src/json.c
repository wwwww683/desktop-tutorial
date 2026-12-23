/* 极简 JSON：递归下降解析，只支持本 App 需要的子集。无动态分配器依赖。 */
#include "xju_core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

typedef struct { char *key; xju_json *val; } xju_kv;

struct xju_json {
  xju_json_type type;
  union {
    int b;
    double n;
    char *s;
    struct { xju_json **v; int n; int cap; } arr;
    struct { xju_kv *v; int n; int cap; } obj;
  } u;
};

typedef struct {
  const char *p;
  const char *start;
  char *err;
  size_t errsz;
  int failed;
} cursor;

static void fail(cursor *c, const char *msg) {
  if (c->failed) return;
  c->failed = 1;
  if (c->err && c->errsz) {
    snprintf(c->err, c->errsz, "offset %ld: %s", (long)(c->p - c->start), msg);
  }
}

static xju_json *jnew(xju_json_type t) {
  xju_json *v = (xju_json *)calloc(1, sizeof(*v));
  if (v) v->type = t;
  return v;
}

void xju_json_free(xju_json *v) {
  int i;
  if (!v) return;
  switch (v->type) {
    case XJU_JSON_STR: free(v->u.s); break;
    case XJU_JSON_ARR:
      for (i = 0; i < v->u.arr.n; i++) xju_json_free(v->u.arr.v[i]);
      free(v->u.arr.v);
      break;
    case XJU_JSON_OBJ:
      for (i = 0; i < v->u.obj.n; i++) {
        free(v->u.obj.v[i].key);
        xju_json_free(v->u.obj.v[i].val);
      }
      free(v->u.obj.v);
      break;
    default: break;
  }
  free(v);
}

static void skip_ws(cursor *c) {
  while (*c->p == ' ' || *c->p == '\t' || *c->p == '\n' || *c->p == '\r') c->p++;
}

static int is_hex(char ch) {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}
static int hexval(char ch) {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
  return ch - 'A' + 10;
}

/* 把 UTF-16 码点写成 UTF-8，返回写入字节数 */
static int put_utf8(char *out, unsigned cp) {
  if (cp < 0x80) { out[0] = (char)cp; return 1; }
  if (cp < 0x800) {
    out[0] = (char)(0xC0 | (cp >> 6));
    out[1] = (char)(0x80 | (cp & 0x3F));
    return 2;
  }
  if (cp < 0x10000) {
    out[0] = (char)(0xE0 | (cp >> 12));
    out[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
    out[2] = (char)(0x80 | (cp & 0x3F));
    return 3;
  }
  out[0] = (char)(0xF0 | (cp >> 18));
  out[1] = (char)(0x80 | ((cp >> 12) & 0x3F));
  out[2] = (char)(0x80 | ((cp >> 6) & 0x3F));
  out[3] = (char)(0x80 | (cp & 0x3F));
  return 4;
}

/* 解析一个字符串字面量，返回 malloc 的 UTF-8 串 */
static char *parse_string(cursor *c) {
  size_t cap = 32, len = 0;
  char *buf;
  if (*c->p != '"') { fail(c, "expected string"); return NULL; }
  c->p++;
  buf = (char *)malloc(cap);
  if (!buf) { fail(c, "out of memory"); return NULL; }
  while (*c->p && *c->p != '"') {
    unsigned cp = 0;
    char tmp[4];
    int n, need = 1;
    if (*c->p == '\\') {
      c->p++;
      switch (*c->p) {
        case '"': case '\\': case '/': tmp[0] = *c->p; n = 1; c->p++; break;
        case 'b': tmp[0] = '\b'; n = 1; c->p++; break;
        case 'f': tmp[0] = '\f'; n = 1; c->p++; break;
        case 'n': tmp[0] = '\n'; n = 1; c->p++; break;
        case 'r': tmp[0] = '\r'; n = 1; c->p++; break;
        case 't': tmp[0] = '\t'; n = 1; c->p++; break;
        case 'u': {
          int k;
          c->p++;
          for (k = 0; k < 4; k++) {
            if (!is_hex(c->p[k])) { fail(c, "bad \\u escape"); free(buf); return NULL; }
            cp = (cp << 4) | (unsigned)hexval(c->p[k]);
          }
          c->p += 4;
          if (cp >= 0xD800 && cp <= 0xDBFF && c->p[0] == '\\' && c->p[1] == 'u') {
            unsigned lo = 0;
            for (k = 0; k < 4; k++) lo = (lo << 4) | (unsigned)hexval(c->p[2 + k]);
            if (lo >= 0xDC00 && lo <= 0xDFFF) {
              cp = 0x10000u + ((cp - 0xD800u) << 10) + (lo - 0xDC00u);
              c->p += 6;
            }
          }
          n = put_utf8(tmp, cp);
          break;
        }
        default: fail(c, "bad escape"); free(buf); return NULL;
      }
      need = n;
      if (len + (size_t)need + 1 > cap) {
        cap = (len + (size_t)need + 1) * 2;
        buf = (char *)realloc(buf, cap);
        if (!buf) { fail(c, "out of memory"); return NULL; }
      }
      memcpy(buf + len, tmp, (size_t)need);
      len += (size_t)need;
      continue;
    }
    if (len + 2 > cap) {
      cap *= 2;
      buf = (char *)realloc(buf, cap);
      if (!buf) { fail(c, "out of memory"); return NULL; }
    }
    buf[len++] = *c->p++;
  }
  if (*c->p != '"') { fail(c, "unterminated string"); free(buf); return NULL; }
  c->p++;
  buf[len] = '\0';
  return buf;
}

static xju_json *parse_value(cursor *c, int depth);

static xju_json *parse_array(cursor *c, int depth) {
  xju_json *v = jnew(XJU_JSON_ARR);
  int cap = 8;
  if (!v) { fail(c, "out of memory"); return NULL; }
  v->u.arr.v = (xju_json **)malloc(sizeof(xju_json *) * (size_t)cap);
  c->p++; /* [ */
  skip_ws(c);
  if (*c->p == ']') { c->p++; return v; }
  for (;;) {
    xju_json *item;
    skip_ws(c);
    item = parse_value(c, depth + 1);
    if (!item) { xju_json_free(v); return NULL; }
    if (v->u.arr.n == cap) {
      cap *= 2;
      v->u.arr.v = (xju_json **)realloc(v->u.arr.v, sizeof(xju_json *) * (size_t)cap);
      if (!v->u.arr.v) { fail(c, "out of memory"); xju_json_free(v); return NULL; }
    }
    v->u.arr.v[v->u.arr.n++] = item;
    skip_ws(c);
    if (*c->p == ',') { c->p++; continue; }
    if (*c->p == ']') { c->p++; return v; }
    fail(c, "expected , or ]");
    xju_json_free(v);
    return NULL;
  }
}

static xju_json *parse_object(cursor *c, int depth) {
  xju_json *v = jnew(XJU_JSON_OBJ);
  int cap = 8;
  if (!v) { fail(c, "out of memory"); return NULL; }
  v->u.obj.v = (xju_kv *)malloc(sizeof(xju_kv) * (size_t)cap);
  c->p++; /* { */
  skip_ws(c);
  if (*c->p == '}') { c->p++; return v; }
  for (;;) {
    char *key;
    xju_json *val;
    skip_ws(c);
    key = parse_string(c);
    if (!key) { xju_json_free(v); return NULL; }
    skip_ws(c);
    if (*c->p != ':') { fail(c, "expected :"); free(key); xju_json_free(v); return NULL; }
    c->p++;
    val = parse_value(c, depth + 1);
    if (!val) { free(key); xju_json_free(v); return NULL; }
    if (v->u.obj.n == cap) {
      cap *= 2;
      v->u.obj.v = (xju_kv *)realloc(v->u.obj.v, sizeof(xju_kv) * (size_t)cap);
      if (!v->u.obj.v) { fail(c, "out of memory"); free(key); xju_json_free(val); xju_json_free(v); return NULL; }
    }
    v->u.obj.v[v->u.obj.n].key = key;
    v->u.obj.v[v->u.obj.n].val = val;
    v->u.obj.n++;
    skip_ws(c);
    if (*c->p == ',') { c->p++; continue; }
    if (*c->p == '}') { c->p++; return v; }
    fail(c, "expected , or }");
    xju_json_free(v);
    return NULL;
  }
}

static xju_json *parse_value(cursor *c, int depth) {
  skip_ws(c);
  if (depth > 64) { fail(c, "nesting too deep"); return NULL; }
  if (*c->p == '{') return parse_object(c, depth);
  if (*c->p == '[') return parse_array(c, depth);
  if (*c->p == '"') {
    char *s = parse_string(c);
    xju_json *v;
    if (!s) return NULL;
    v = jnew(XJU_JSON_STR);
    if (!v) { free(s); fail(c, "out of memory"); return NULL; }
    v->u.s = s;
    return v;
  }
  if (strncmp(c->p, "true", 4) == 0) { xju_json *v = jnew(XJU_JSON_BOOL); c->p += 4; if (v) v->u.b = 1; return v; }
  if (strncmp(c->p, "false", 5) == 0) { xju_json *v = jnew(XJU_JSON_BOOL); c->p += 5; return v; }
  if (strncmp(c->p, "null", 4) == 0) { c->p += 4; return jnew(XJU_JSON_NULL); }
  if (*c->p == '-' || (*c->p >= '0' && *c->p <= '9')) {
    char *end = NULL;
    double n = strtod(c->p, &end);
    xju_json *v;
    if (end == c->p) { fail(c, "bad number"); return NULL; }
    c->p = end;
    v = jnew(XJU_JSON_NUM);
    if (!v) { fail(c, "out of memory"); return NULL; }
    v->u.n = n;
    return v;
  }
  fail(c, "unexpected character");
  return NULL;
}

xju_json *xju_json_parse(const char *text, char *err, size_t errsz) {
  cursor c;
  xju_json *v;
  if (!text) return NULL;
  c.p = text;
  c.start = text;
  c.err = err;
  c.errsz = errsz;
  c.failed = 0;
  if (err && errsz) err[0] = '\0';
  /* 跳过 UTF-8 BOM */
  if ((unsigned char)c.p[0] == 0xEF && (unsigned char)c.p[1] == 0xBB && (unsigned char)c.p[2] == 0xBF) c.p += 3;
  v = parse_value(&c, 0);
  if (!v) return NULL;
  skip_ws(&c);
  if (*c.p != '\0') {
    fail(&c, "trailing characters");
    xju_json_free(v);
    return NULL;
  }
  return v;
}

xju_json_type xju_json_type_of(const xju_json *v) { return v ? v->type : XJU_JSON_NULL; }

const xju_json *xju_json_get(const xju_json *obj, const char *key) {
  int i;
  if (!obj || obj->type != XJU_JSON_OBJ || !key) return NULL;
  for (i = 0; i < obj->u.obj.n; i++) {
    if (strcmp(obj->u.obj.v[i].key, key) == 0) return obj->u.obj.v[i].val;
  }
  return NULL;
}

int xju_json_len(const xju_json *v) {
  if (!v) return 0;
  if (v->type == XJU_JSON_ARR) return v->u.arr.n;
  if (v->type == XJU_JSON_OBJ) return v->u.obj.n;
  return 0;
}

const xju_json *xju_json_at(const xju_json *v, int index) {
  if (!v || v->type != XJU_JSON_ARR || index < 0 || index >= v->u.arr.n) return NULL;
  return v->u.arr.v[index];
}

double xju_json_num(const xju_json *v, double fallback) {
  if (!v) return fallback;
  if (v->type == XJU_JSON_NUM) return v->u.n;
  if (v->type == XJU_JSON_STR) {
    /* 教务系统常把分数写成字符串 */
    char *end = NULL;
    double n = strtod(v->u.s, &end);
    if (end && end != v->u.s && *end == '\0') return n;
  }
  if (v->type == XJU_JSON_BOOL) return v->u.b ? 1 : 0;
  return fallback;
}

const char *xju_json_str(const xju_json *v, const char *fallback) {
  if (!v) return fallback;
  if (v->type == XJU_JSON_STR) return v->u.s;
  return fallback;
}

int xju_json_bool(const xju_json *v, int fallback) {
  if (!v) return fallback;
  if (v->type == XJU_JSON_BOOL) return v->u.b;
  if (v->type == XJU_JSON_NUM) return v->u.n != 0;
  return fallback;
}