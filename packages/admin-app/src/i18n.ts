import { getLocales } from 'expo-localization';

/**
 * The app follows the phone's language: Arabic for Arabic, English for anything else.
 * It is read once when the app starts, like the right-to-left layout, which Android
 * also sets when the app starts.
 */
export const isArabic = getLocales()[0]?.languageCode === 'ar';

const en = {
  heading: 'Admin Panel',
  notConfigured:
    'Not connected: set the Worker URL and admin key in packages/admin-app/.env, then rebuild the app.',
  notConnected: 'The app is not connected to a server yet',
  networkError: 'Could not reach the server. Check your connection and try again.',
  serverError: (status: number) => `Server error (${status})`,
  somethingWrong: 'Something went wrong',
  tabs: { register: 'Register', search: 'Search', delete: 'Delete', video: 'Video' },
  hints: {
    register: 'Create a user and generate their code.',
    search: "Look up a user's code by email.",
    delete: 'Permanently remove a user by email.',
    video: 'Save a video name and link.',
  },
  buttons: {
    register: 'Register user',
    search: 'Search user',
    delete: 'Delete user',
    video: 'Add video',
  },
  userEmail: 'User email',
  deleteTitle: 'Delete user?',
  deleteMessage: (email: string) => `${email} and their code will be permanently removed.`,
  cancel: 'Cancel',
  delete: 'Delete',
  deleted: (email: string) => `${email} was deleted.`,
  userRegistered: 'User registered',
  userFound: 'User found',
  email: 'Email',
  code: 'Code',
  copyCode: 'Copy code',
  copied: 'Copied',
  videoName: 'Video name',
  videoLink: 'Video link',
  videoAdded: (name: string) => `"${name}" was added.`,
};

const ar: typeof en = {
  heading: 'لوحة التحكم',
  notConfigured:
    'غير متصل: اضبط رابط الخادم ومفتاح المسؤول في packages/admin-app/.env ثم أعد بناء التطبيق.',
  notConnected: 'التطبيق غير متصل بالخادم بعد',
  networkError: 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت وحاول مرة أخرى.',
  serverError: (status) => `خطأ في الخادم (${status})`,
  somethingWrong: 'حدث خطأ ما',
  tabs: { register: 'تسجيل', search: 'بحث', delete: 'حذف', video: 'فيديو' },
  hints: {
    register: 'أنشئ مستخدمًا وولّد رمزه.',
    search: 'ابحث عن رمز مستخدم بواسطة بريده الإلكتروني.',
    delete: 'احذف مستخدمًا نهائيًا بواسطة بريده الإلكتروني.',
    video: 'احفظ اسم الفيديو ورابطه.',
  },
  buttons: {
    register: 'تسجيل المستخدم',
    search: 'البحث عن المستخدم',
    delete: 'حذف المستخدم',
    video: 'إضافة الفيديو',
  },
  userEmail: 'البريد الإلكتروني للمستخدم',
  deleteTitle: 'حذف المستخدم؟',
  deleteMessage: (email) => `سيتم حذف ${email} ورمزه نهائيًا.`,
  cancel: 'إلغاء',
  delete: 'حذف',
  deleted: (email) => `تم حذف ${email}.`,
  userRegistered: 'تم تسجيل المستخدم',
  userFound: 'تم العثور على المستخدم',
  email: 'البريد الإلكتروني',
  code: 'الرمز',
  copyCode: 'نسخ الرمز',
  copied: 'تم النسخ',
  videoName: 'اسم الفيديو',
  videoLink: 'رابط الفيديو',
  videoAdded: (name) => `تمت إضافة "${name}".`,
};

/** Arabic for the error codes the server can send this app. English uses the server's text. */
const arabicErrors: Record<string, string> = {
  invalid_admin_key: 'مفتاح المسؤول غير صحيح',
  invalid_email: 'أدخل بريدًا إلكترونيًا صحيحًا',
  email_taken: 'هذا البريد الإلكتروني مسجّل بالفعل',
  user_not_found: 'لا يوجد مستخدم بهذا البريد الإلكتروني',
  missing_name: 'أدخل اسم الفيديو',
  name_too_long: 'يمكن أن يتكون الاسم من 200 حرف كحد أقصى',
  invalid_link: 'أدخل رابطًا صحيحًا يبدأ بـ http:// أو https://',
  server_error: 'خطأ في الخادم',
};

export const t = isArabic ? ar : en;

/** The message to show for an error the server sent. */
export function serverMessage(code: string | undefined, english: string): string {
  return (isArabic && code && arabicErrors[code]) || english;
}
