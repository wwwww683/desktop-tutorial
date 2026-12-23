/* JNI 桥：给 Android 壳调用。
   包名 cn.edu.xju.schedule.core，类 NativeCore：
     static native double  nativePoint(double score);
     static native double  nativeGpa(String gradesJson);
     static native String  nativeStatsJson(String gradesJson);
     static native String  version();
   需要 NDK 才能编成 libxju_core.so；本机没有 NDK，这一段未在设备上验证过。 */
#include <jni.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "xju_core.h"

static char *jstr_dup(JNIEnv *env, jstring s) {
  const char *utf;
  char *copy;
  if (!s) return NULL;
  utf = (*env)->GetStringUTFChars(env, s, NULL);
  if (!utf) return NULL;
  copy = (char *)malloc(strlen(utf) + 1);
  if (copy) strcpy(copy, utf);
  (*env)->ReleaseStringUTFChars(env, s, utf);
  return copy;
}

JNIEXPORT jdouble JNICALL
Java_cn_edu_xju_schedule_core_NativeCore_nativePoint(JNIEnv *env, jclass cls, jdouble score) {
  (void)env; (void)cls;
  return (jdouble)xju_course_point((double)score);
}

JNIEXPORT jdouble JNICALL
Java_cn_edu_xju_schedule_core_NativeCore_nativeGpa(JNIEnv *env, jclass cls, jstring json) {
  char *text, err[160];
  xju_courses courses;
  xju_stats st;
  double gpa = 0.0;
  (void)cls;
  text = jstr_dup(env, json);
  if (!text) return 0.0;
  courses.items = NULL;
  courses.count = 0;
  if (xju_courses_from_json(text, &courses, err, sizeof(err)) == 0) {
    if (xju_grade_stats(&courses, &st) == 0) gpa = st.gpa;
    xju_courses_free(&courses);
  }
  free(text);
  return (jdouble)gpa;
}

JNIEXPORT jstring JNICALL
Java_cn_edu_xju_schedule_core_NativeCore_nativeStatsJson(JNIEnv *env, jclass cls, jstring json) {
  char *text, err[160], out[320];
  xju_courses courses;
  xju_stats st;
  (void)cls;
  text = jstr_dup(env, json);
  if (!text) return (*env)->NewStringUTF(env, "{\"ok\":false}");
  courses.items = NULL;
  courses.count = 0;
  if (xju_courses_from_json(text, &courses, err, sizeof(err)) != 0) {
    snprintf(out, sizeof(out), "{\"ok\":false,\"error\":\"%s\"}", err);
    free(text);
    return (*env)->NewStringUTF(env, out);
  }
  free(text);
  if (xju_grade_stats(&courses, &st) != 0) {
    xju_courses_free(&courses);
    return (*env)->NewStringUTF(env, "{\"ok\":false,\"error\":\"no grades\"}");
  }
  snprintf(out, sizeof(out),
           "{\"ok\":true,\"count\":%d,\"numeric\":%d,\"credits\":%.1f,\"earned\":%.1f,"
           "\"weighted\":%.2f,\"gpa\":%.2f,\"pointSum\":%.2f}",
           st.count, st.numeric_count, st.credits, st.earned, st.weighted, st.gpa, st.point_sum);
  xju_courses_free(&courses);
  return (*env)->NewStringUTF(env, out);
}

JNIEXPORT jstring JNICALL
Java_cn_edu_xju_schedule_core_NativeCore_version(JNIEnv *env, jclass cls) {
  (void)cls;
  return (*env)->NewStringUTF(env, XJU_CORE_VERSION);
}