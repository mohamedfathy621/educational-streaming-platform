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
  tabs: { register: 'Register', search: 'Search', delete: 'Delete', video: 'Videos' },
  hints: {
    register: 'Create a user and generate their code.',
    search: "Look up a user's code by email.",
    delete: 'Permanently remove a user by email.',
    video: 'Upload, rename and delete videos.',
  },
  buttons: {
    register: 'Register user',
    search: 'Search user',
    delete: 'Delete user',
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
  videoSources: { file: 'Upload a file', link: 'Paste a link' },
  chooseVideo: 'Choose video',
  chooseAnother: 'Choose another video',
  megabytes: (size: number) => `${size} MB`,
  uploadVideo: 'Upload video',
  addVideo: 'Add video',
  uploading: (percent: number) => `Uploading: ${percent}%`,
  keepOpen: 'Keep the app open until the upload finishes.',
  cancelUpload: 'Cancel upload',
  uploadCanceled: 'The upload was canceled.',
  uploadInterrupted: 'The upload was interrupted. Check your connection and try again.',
  uploadDenied: 'Backblaze refused the upload. The storage key needs Read and Write access.',
  uploadFailed: (status: number) => `The upload failed (${status}). Try again.`,
  allVideos: 'All videos',
  searchVideos: 'Search videos',
  noVideos: 'No videos yet.',
  noMatch: (term: string) => `No videos match "${term}".`,
  loadMore: 'Load more',
  tryAgain: 'Try again',
  editName: 'Edit name',
  editNameOf: (name: string) => `Edit the name of ${name}`,
  deleteNamed: (name: string) => `Delete ${name}`,
  save: 'Save',
  deleteVideoTitle: 'Delete video?',
  deleteVideoMessage: (name: string) =>
    `"${name}" will be permanently removed, including its file in Backblaze.`,
};

const ar: typeof en = {
  heading: 'لوحة التحكم',
  notConfigured:
    'غير متصل: اضبط رابط الخادم ومفتاح المسؤول في packages/admin-app/.env ثم أعد بناء التطبيق.',
  notConnected: 'التطبيق غير متصل بالخادم بعد',
  networkError: 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت وحاول مرة أخرى.',
  serverError: (status) => `خطأ في الخادم (${status})`,
  somethingWrong: 'حدث خطأ ما',
  tabs: { register: 'تسجيل', search: 'بحث', delete: 'حذف', video: 'الفيديو' },
  hints: {
    register: 'أنشئ مستخدمًا وولّد رمزه.',
    search: 'ابحث عن رمز مستخدم بواسطة بريده الإلكتروني.',
    delete: 'احذف مستخدمًا نهائيًا بواسطة بريده الإلكتروني.',
    video: 'ارفع الفيديوهات وعدّل أسماءها واحذفها.',
  },
  buttons: {
    register: 'تسجيل المستخدم',
    search: 'البحث عن المستخدم',
    delete: 'حذف المستخدم',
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
  videoSources: { file: 'رفع ملف', link: 'لصق رابط' },
  chooseVideo: 'اختيار فيديو',
  chooseAnother: 'اختيار فيديو آخر',
  megabytes: (size) => `${size} م.ب`,
  uploadVideo: 'رفع الفيديو',
  addVideo: 'إضافة الفيديو',
  uploading: (percent) => `جارٍ الرفع: ${percent}%`,
  keepOpen: 'أبقِ التطبيق مفتوحًا حتى ينتهي الرفع.',
  cancelUpload: 'إلغاء الرفع',
  uploadCanceled: 'تم إلغاء الرفع.',
  uploadInterrupted: 'انقطع الرفع. تحقّق من اتصالك بالإنترنت وحاول مرة أخرى.',
  uploadDenied: 'رفضت Backblaze الرفع. يحتاج مفتاح التخزين إلى صلاحية القراءة والكتابة.',
  uploadFailed: (status) => `فشل الرفع (${status}). حاول مرة أخرى.`,
  allVideos: 'كل الفيديوهات',
  searchVideos: 'ابحث في الفيديوهات',
  noVideos: 'لا توجد فيديوهات بعد.',
  noMatch: (term) => `لا توجد فيديوهات تطابق "${term}".`,
  loadMore: 'عرض المزيد',
  tryAgain: 'حاول مرة أخرى',
  editName: 'تعديل الاسم',
  editNameOf: (name) => `تعديل اسم ${name}`,
  deleteNamed: (name) => `حذف ${name}`,
  save: 'حفظ',
  deleteVideoTitle: 'حذف الفيديو؟',
  deleteVideoMessage: (name) => `سيتم حذف "${name}" نهائيًا، بما في ذلك ملفه في Backblaze.`,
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
  query_too_long: 'يمكن أن يتكون البحث من 100 حرف كحد أقصى',
  video_not_found: 'هذا الفيديو غير موجود',
  unsupported_video: 'اختر فيديو بصيغة MP4 أو M4V أو MOV أو WebM أو MKV',
  invalid_file_size: 'الملف فارغ أو حجمه غير معروف',
  file_too_large: 'الحد الأقصى لحجم الفيديو هو 5 جيجابايت',
  storage_not_configured: 'لم يتم إعداد تخزين الفيديو بعد',
  storage_denied: 'مفتاح Backblaze لا يسمح بذلك. يحتاج إلى صلاحية القراءة والكتابة',
  storage_error: 'خطأ في تخزين الفيديو',
  server_error: 'خطأ في الخادم',
};

export const t = isArabic ? ar : en;

/** The message to show for an error the server sent. */
export function serverMessage(code: string | undefined, english: string): string {
  return (isArabic && code && arabicErrors[code]) || english;
}
