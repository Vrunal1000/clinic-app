import type { Locale } from "@/lib/hosts";

const en = {
  skip: "Skip to content",
  rates: "Rates", doctors: "Doctors", rights: "Patient rights", contact: "Contact", book: "Book appointment",
  registration: "Registration", regNo: "Registration number", issued: "Issued on", expires: "Valid until",
  provisional: "Provisional registration", permanent: "Permanent registration", prior_law: "Registration under earlier law",
  expired: "Expired", viewCertificate: "View certificate", noRegistration: "Registration details have not been added yet.",
  qualification: "Qualification", council: "Council", schedule: "Schedule", noDoctors: "Doctor details have not been added yet.",
  ratesNote: "Rates displayed by this establishment. Additional non-emergency charges need a written estimate and your consent.",
  search: "Search services", all: "All", opd: "OPD", procedure: "Procedures", lab_test: "Lab tests", bed_room: "Bed and room",
  service: "Service", rate: "Rate", noMatch: "No matching services.", noRates: "Rates have not been published yet.",
  version: "Version", effective: "Published on",
  rightsIntro: "Your rights as a patient", responsibilities: "How you can help us",
  responsibilitiesNote: "Guidance from this establishment, not a legal requirement.",
  emergency: "Emergency", grievance: "Complaints and grievances", hours: "Opening hours", address: "Address", phone: "Phone",
  complaintNote: "You may also ask reception to record your complaint in the complaint register.",
  bookIntro: "Send a request and the clinic will contact you. This does not confirm a booking. For emergencies, call instead.",
  name: "Your name", mobile: "Mobile number", mobileHint: "10 digits", date: "Preferred date", time: "Preferred time",
  morning: "Morning", afternoon: "Afternoon", evening: "Evening", any: "Any time",
  requestType: "Request type", appointment: "Appointment", callback: "Call me back",
  consent: "I agree that this clinic may use these details to contact me about this request.",
  send: "Send request", sending: "Sending...", sent: "Your request has been sent.", whatsapp: "Continue on WhatsApp",
  invalid: "Check your name, 10-digit mobile number, date and consent.", limited: "Too many requests. Try again later or call the clinic.",
  failed: "The request could not be sent. Please call the clinic.",
  systems: "Systems of medicine", language: "Language",
};

export type Dictionary = Record<keyof typeof en, string>;

const mr: Dictionary = {
  skip: "मुख्य मजकुराकडे जा",
  rates: "दर", doctors: "डॉक्टर", rights: "रुग्णांचे हक्क", contact: "संपर्क", book: "अपॉइंटमेंट घ्या",
  registration: "नोंदणी", regNo: "नोंदणी क्रमांक", issued: "दिल्याची तारीख", expires: "वैधता",
  provisional: "तात्पुरती नोंदणी", permanent: "कायम नोंदणी", prior_law: "पूर्वीच्या कायद्यानुसार नोंदणी",
  expired: "मुदत संपली", viewCertificate: "प्रमाणपत्र पहा", noRegistration: "नोंदणीची माहिती अद्याप दिलेली नाही.",
  qualification: "पात्रता", council: "परिषद", schedule: "वेळापत्रक", noDoctors: "डॉक्टरांची माहिती अद्याप दिलेली नाही.",
  ratesNote: "या आस्थापनेने प्रदर्शित केलेले दर. आपत्कालीन नसलेल्या अतिरिक्त शुल्कासाठी लेखी अंदाजपत्रक आणि आपली संमती आवश्यक आहे.",
  search: "सेवा शोधा", all: "सर्व", opd: "ओपीडी", procedure: "प्रक्रिया", lab_test: "प्रयोगशाळा तपासण्या", bed_room: "बेड व खोली",
  service: "सेवा", rate: "दर", noMatch: "जुळणारी सेवा नाही.", noRates: "दर अद्याप प्रकाशित केलेले नाहीत.",
  version: "आवृत्ती", effective: "प्रकाशन दिनांक",
  rightsIntro: "रुग्ण म्हणून आपले हक्क", responsibilities: "आपण कशी मदत करू शकता",
  responsibilitiesNote: "ही आस्थापनेची मार्गदर्शक सूचना आहे, कायदेशीर अट नाही.",
  emergency: "आपत्कालीन", grievance: "तक्रार निवारण", hours: "कामकाजाची वेळ", address: "पत्ता", phone: "फोन",
  complaintNote: "आपली तक्रार तक्रार नोंदवहीत नोंदवण्यास स्वागतकक्षाला सांगू शकता.",
  bookIntro: "विनंती पाठवा, क्लिनिक आपल्याशी संपर्क साधेल. यामुळे अपॉइंटमेंट निश्चित होत नाही. आपत्कालीन स्थितीत फोन करा.",
  name: "आपले नाव", mobile: "मोबाइल क्रमांक", mobileHint: "10 अंकी", date: "पसंतीची तारीख", time: "पसंतीची वेळ",
  morning: "सकाळ", afternoon: "दुपार", evening: "संध्याकाळ", any: "कोणतीही वेळ",
  requestType: "विनंतीचा प्रकार", appointment: "अपॉइंटमेंट", callback: "मला फोन करा",
  consent: "या विनंतीबाबत संपर्क साधण्यासाठी क्लिनिक ही माहिती वापरू शकते, यास माझी संमती आहे.",
  send: "विनंती पाठवा", sending: "पाठवत आहे...", sent: "आपली विनंती पाठवली आहे.", whatsapp: "WhatsApp वर पुढे जा",
  invalid: "नाव, 10 अंकी मोबाइल क्रमांक, तारीख आणि संमती तपासा.", limited: "खूप विनंत्या झाल्या. नंतर प्रयत्न करा किंवा फोन करा.",
  failed: "विनंती पाठवता आली नाही. कृपया क्लिनिकला फोन करा.",
  systems: "वैद्यकीय पद्धती", language: "भाषा",
};

const hi: Dictionary = {
  skip: "मुख्य सामग्री पर जाएँ",
  rates: "दरें", doctors: "डॉक्टर", rights: "मरीज़ों के अधिकार", contact: "संपर्क", book: "अपॉइंटमेंट लें",
  registration: "पंजीकरण", regNo: "पंजीकरण संख्या", issued: "जारी करने की तिथि", expires: "वैधता",
  provisional: "अस्थायी पंजीकरण", permanent: "स्थायी पंजीकरण", prior_law: "पूर्व कानून के अंतर्गत पंजीकरण",
  expired: "अवधि समाप्त", viewCertificate: "प्रमाणपत्र देखें", noRegistration: "पंजीकरण की जानकारी अभी नहीं दी गई है।",
  qualification: "योग्यता", council: "परिषद", schedule: "समय-सारणी", noDoctors: "डॉक्टरों की जानकारी अभी नहीं दी गई है।",
  ratesNote: "इस प्रतिष्ठान द्वारा प्रदर्शित दरें। गैर-आपातकालीन अतिरिक्त शुल्क के लिए लिखित अनुमान और आपकी सहमति आवश्यक है।",
  search: "सेवा खोजें", all: "सभी", opd: "ओपीडी", procedure: "प्रक्रियाएँ", lab_test: "लैब जाँच", bed_room: "बेड और कमरा",
  service: "सेवा", rate: "दर", noMatch: "कोई मेल खाती सेवा नहीं।", noRates: "दरें अभी प्रकाशित नहीं हुई हैं।",
  version: "संस्करण", effective: "प्रकाशन तिथि",
  rightsIntro: "मरीज़ के रूप में आपके अधिकार", responsibilities: "आप कैसे मदद कर सकते हैं",
  responsibilitiesNote: "यह प्रतिष्ठान का मार्गदर्शन है, कानूनी शर्त नहीं।",
  emergency: "आपातकाल", grievance: "शिकायत निवारण", hours: "खुलने का समय", address: "पता", phone: "फ़ोन",
  complaintNote: "आप रिसेप्शन से अपनी शिकायत शिकायत रजिस्टर में दर्ज करने के लिए भी कह सकते हैं।",
  bookIntro: "अनुरोध भेजें, क्लिनिक आपसे संपर्क करेगा। इससे बुकिंग पक्की नहीं होती। आपातकाल में फ़ोन करें।",
  name: "आपका नाम", mobile: "मोबाइल नंबर", mobileHint: "10 अंक", date: "पसंदीदा तिथि", time: "पसंदीदा समय",
  morning: "सुबह", afternoon: "दोपहर", evening: "शाम", any: "कोई भी समय",
  requestType: "अनुरोध का प्रकार", appointment: "अपॉइंटमेंट", callback: "मुझे फ़ोन करें",
  consent: "मैं सहमत हूँ कि क्लिनिक इस अनुरोध के बारे में संपर्क करने के लिए इन विवरणों का उपयोग कर सकता है।",
  send: "अनुरोध भेजें", sending: "भेजा जा रहा है...", sent: "आपका अनुरोध भेज दिया गया है।", whatsapp: "WhatsApp पर जारी रखें",
  invalid: "नाम, 10 अंकों का मोबाइल नंबर, तिथि और सहमति जाँचें।", limited: "बहुत अधिक अनुरोध। बाद में प्रयास करें या फ़ोन करें।",
  failed: "अनुरोध नहीं भेजा जा सका। कृपया क्लिनिक को फ़ोन करें।",
  systems: "चिकित्सा पद्धतियाँ", language: "भाषा",
};

export const dictionaries: Record<Locale, Dictionary> = { en, mr, hi };

export const SYSTEM_NAMES: Record<string, Record<Locale, string>> = {
  allopathy: { en: "Allopathy", mr: "ॲलोपॅथी", hi: "एलोपैथी" },
  ayurveda: { en: "Ayurveda", mr: "आयुर्वेद", hi: "आयुर्वेद" },
  homoeopathy: { en: "Homoeopathy", mr: "होमिओपॅथी", hi: "होम्योपैथी" },
  unani: { en: "Unani", mr: "युनानी", hi: "यूनानी" },
  siddha: { en: "Siddha", mr: "सिद्ध", hi: "सिद्ध" },
  yoga_naturopathy: { en: "Yoga and Naturopathy", mr: "योग व निसर्गोपचार", hi: "योग और प्राकृतिक चिकित्सा" },
};

export const localName = (row: { name_en: string; name_mr: string; name_hi: string }, locale: Locale) =>
  row[`name_${locale}`] || row.name_en;

export const formatDate = (iso: string, locale: Locale) =>
  new Intl.DateTimeFormat(`${locale}-IN`, { dateStyle: "long", timeZone: "Asia/Kolkata", numberingSystem: "latn" }).format(new Date(iso));
