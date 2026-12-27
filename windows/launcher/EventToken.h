/* The mingw-w64 release in the toolchain image predates this SDK header. WebView2.h needs only the struct. */
#ifndef CB_EVENTTOKEN_H
#define CB_EVENTTOKEN_H
typedef struct EventRegistrationToken { __int64 value; } EventRegistrationToken;
#endif
