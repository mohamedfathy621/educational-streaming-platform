import { getLocales } from 'expo-localization';

/**
 * The app follows the phone's language: Arabic for Arabic, English for anything else.
 * It is read once when the app starts, like the right-to-left layout, which Android
 * also sets when the app starts.
 */
export const isArabic = getLocales()[0]?.languageCode === 'ar';

const en = {
  notConnected: 'The app is not connected to a server yet',
  networkError: 'Could not reach the server. Check your connection and try again.',
  serverError: (status: number) => `Server error (${status})`,
  somethingWrong: 'Something went wrong',
  accountInactive: 'Your account is no longer active. Ask for a new code.',
  loading: 'Loading',
  loginHeading: 'Log in',
  loginHint:
    'Enter your email and the code you were given. Your account will be linked to this phone.',
  email: 'Email',
  code: 'Code',
  loginButton: 'Log in',
  videos: 'Videos',
  logout: 'Log out',
  logoutTitle: 'Log out?',
  logoutMessage: 'You will need your email and code to log in again.',
  cancel: 'Cancel',
  searchPlaceholder: 'Search videos',
  searching: 'Searching',
  noVideos: 'No videos yet.',
  noMatch: (query: string) => `No videos match "${query}".`,
  tryAgain: 'Try again',
  view: 'View',
  viewVideo: (name: string) => `View ${name}`,
  back: 'Back',
  backToVideos: 'Back to videos',
  playError: 'This video could not be played. Check your connection and try again.',
  loadingVideo: 'Loading video',
};

const ar: typeof en = {
  notConnected: 'التطبيق غير متصل بالخادم بعد',
  networkError: 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت وحاول مرة أخرى.',
  serverError: (status) => `خطأ في الخادم (${status})`,
  somethingWrong: 'حدث خطأ ما',
  accountInactive: 'حسابك لم يعد نشطًا. اطلب رمزًا جديدًا.',
  loading: 'جارٍ التحميل',
  loginHeading: 'تسجيل الدخول',
  loginHint: 'أدخل بريدك الإلكتروني والرمز الذي حصلت عليه. سيتم ربط حسابك بهذا الهاتف.',
  email: 'البريد الإلكتروني',
  code: 'الرمز',
  loginButton: 'تسجيل الدخول',
  videos: 'الفيديوهات',
  logout: 'تسجيل الخروج',
  logoutTitle: 'تسجيل الخروج؟',
  logoutMessage: 'ستحتاج إلى بريدك الإلكتروني والرمز لتسجيل الدخول مرة أخرى.',
  cancel: 'إلغاء',
  searchPlaceholder: 'ابحث عن فيديو',
  searching: 'جارٍ البحث',
  noVideos: 'لا توجد فيديوهات بعد.',
  noMatch: (query) => `لا توجد فيديوهات تطابق "${query}".`,
  tryAgain: 'حاول مرة أخرى',
  view: 'مشاهدة',
  viewVideo: (name) => `مشاهدة ${name}`,
  back: 'رجوع',
  backToVideos: 'العودة إلى الفيديوهات',
  playError: 'تعذّر تشغيل هذا الفيديو. تحقّق من اتصالك وحاول مرة أخرى.',
  loadingVideo: 'جارٍ تحميل الفيديو',
};

/** Arabic for the error codes the server can send this app. English uses the server's text. */
const arabicErrors: Record<string, string> = {
  wrong_credentials: 'البريد الإلكتروني أو الرمز غير صحيح',
  device_mismatch: 'هذا الحساب مستخدم بالفعل على جهاز آخر',
  invalid_email: 'أدخل بريدًا إلكترونيًا صحيحًا',
  missing_code: 'أدخل الرمز',
  invalid_device: 'تعذّر التعرّف على هذا الجهاز',
  query_too_long: 'يمكن أن يتكون البحث من 100 حرف كحد أقصى',
  server_error: 'خطأ في الخادم',
};

export const t = isArabic ? ar : en;

/** The message to show for an error the server sent. */
export function serverMessage(code: string | undefined, english: string): string {
  return (isArabic && code && arabicErrors[code]) || english;
}
