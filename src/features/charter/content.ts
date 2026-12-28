import type { Locale } from "@/lib/hosts";

type Text = Record<Locale, string>;

/**
 * Plain-language summary of section 13(1)(a)-(k) of the Bill as passed on 17 December 2026.
 * Marathi and Hindi need review by a fluent speaker before launch.
 */
export const PATIENT_RIGHTS: readonly Text[] = [
  {
    en: "Information about your illness, its provisional diagnosis, the proposed investigation and treatment, and the estimated cost, which may be revised as treatment progresses.",
    mr: "आजाराचे स्वरूप, प्राथमिक निदान, प्रस्तावित तपासण्या व उपचार आणि अंदाजे खर्च यांची माहिती मिळणे. उपचारादरम्यान खर्चाचा अंदाज बदलू शकतो.",
    hi: "बीमारी का स्वरूप, प्रारंभिक निदान, प्रस्तावित जाँच व उपचार और अनुमानित खर्च की जानकारी पाना। उपचार के दौरान अनुमान बदल सकता है।",
  },
  {
    en: "Access to your medical records and case papers, and copies of them.",
    mr: "आपल्या वैद्यकीय नोंदी व केस पेपर पाहणे आणि त्यांच्या प्रती मिळणे.",
    hi: "अपने चिकित्सा रिकॉर्ड और केस पेपर देखना तथा उनकी प्रतियाँ पाना।",
  },
  {
    en: "Give or refuse informed consent before any investigation or procedure, except where immediate life-saving treatment is needed and consent cannot be obtained.",
    mr: "कोणत्याही तपासणी किंवा प्रक्रियेपूर्वी माहितीपूर्ण संमती देणे किंवा नाकारणे. जीव वाचवण्यासाठी तातडीचे उपचार आवश्यक असून संमती घेणे शक्य नसल्यास अपवाद.",
    hi: "किसी भी जाँच या प्रक्रिया से पहले सूचित सहमति देना या मना करना। जीवन बचाने के लिए तुरंत उपचार आवश्यक हो और सहमति लेना संभव न हो, तो अपवाद।",
  },
  {
    en: "Seek a second opinion from an expert medical practitioner.",
    mr: "तज्ज्ञ वैद्यकीय व्यावसायिकाकडून दुसरे मत घेणे.",
    hi: "विशेषज्ञ चिकित्सक से दूसरी राय लेना।",
  },
  {
    en: "Privacy, confidentiality and human dignity during treatment, subject to disclosure required by law.",
    mr: "उपचारादरम्यान खासगीपणा, गोपनीयता आणि मानवी प्रतिष्ठा जपली जाणे; कायद्याने आवश्यक माहिती देण्याच्या अधीन.",
    hi: "उपचार के दौरान निजता, गोपनीयता और मानवीय गरिमा; कानून द्वारा आवश्यक प्रकटीकरण के अधीन।",
  },
  {
    en: "Equal treatment without discrimination on the ground of religion, race, caste, sex, place of birth, language, disability, gender identity or health status, including HIV status.",
    mr: "धर्म, वंश, जात, लिंग, जन्मस्थान, भाषा, दिव्यांगत्व, लिंगओळख किंवा एचआयव्हीसह आरोग्यस्थिती यावरून भेदभाव न होता समान उपचार मिळणे.",
    hi: "धर्म, नस्ल, जाति, लिंग, जन्मस्थान, भाषा, दिव्यांगता, लैंगिक पहचान या एचआईवी सहित स्वास्थ्य स्थिति के आधार पर भेदभाव के बिना समान उपचार पाना।",
  },
  {
    en: "Be informed of the displayed rates and receive an itemised bill.",
    mr: "प्रदर्शित दरांची माहिती आणि बाबनिहाय बिल मिळणे.",
    hi: "प्रदर्शित दरों की जानकारी और मदवार बिल पाना।",
  },
  { en: "Receive a discharge card.", mr: "डिस्चार्ज कार्ड मिळणे.", hi: "डिस्चार्ज कार्ड पाना।" },
  {
    en: "Record a complaint in the establishment's complaint register.",
    mr: "आस्थापनेच्या तक्रार नोंदवहीत तक्रार नोंदवणे.",
    hi: "प्रतिष्ठान के शिकायत रजिस्टर में शिकायत दर्ज करना।",
  },
  {
    en: "Choose an alternative system of medicine.",
    mr: "पर्यायी वैद्यकीय उपचार पद्धती निवडणे.",
    hi: "वैकल्पिक चिकित्सा पद्धति चुनना।",
  },
  {
    en: "Choose where to obtain diagnostics and medicines.",
    mr: "तपासण्या आणि औषधे कोठून घ्यायची हे निवडणे.",
    hi: "जाँच और दवाइयाँ कहाँ से लेनी हैं, यह चुनना।",
  },
];

/** Guidance only: the Bill does not list patient responsibilities. */
export const PATIENT_RESPONSIBILITIES: readonly Text[] = [
  {
    en: "Give accurate information about your health, medicines and allergies.",
    mr: "आपले आरोग्य, औषधे आणि अ‍ॅलर्जी यांची अचूक माहिती द्या.",
    hi: "अपने स्वास्थ्य, दवाओं और एलर्जी की सही जानकारी दें।",
  },
  {
    en: "Ask questions if you do not understand the treatment or its cost.",
    mr: "उपचार किंवा खर्च समजला नसल्यास प्रश्न विचारा.",
    hi: "उपचार या खर्च समझ में न आए तो प्रश्न पूछें।",
  },
  {
    en: "Treat staff and other patients with respect.",
    mr: "कर्मचारी आणि इतर रुग्णांशी आदराने वागा.",
    hi: "कर्मचारियों और अन्य मरीज़ों के साथ सम्मान से पेश आएँ।",
  },
  {
    en: "Keep your bills and medical papers safely.",
    mr: "आपली बिले आणि वैद्यकीय कागदपत्रे जपून ठेवा.",
    hi: "अपने बिल और चिकित्सा कागज़ात सुरक्षित रखें।",
  },
];
