import type { ConversationLanguage, NdrReason } from "./types.js";

type CopyKey = "initial" | "optOut" | "close" | "redirect" | "noPromise" | "confirm" | "needAddress" | "needPincode" | "needSlot" | "resolved" | "reminder";

const copy: Record<ConversationLanguage, Record<CopyKey, string>> = {
  en: {
    initial: "We could not complete your delivery. Reply with a suitable date and morning, afternoon, or evening slot; you can also update the address, switch to prepaid, or request return.",
    optOut: "You have been opted out. We will not send further delivery messages.",
    close: "Sorry for the inconvenience. I will close this chat and our support team can help if needed.",
    redirect: "I can help only with this delivery. Would you like to reschedule, update the address, switch to prepaid, or return it?",
    noPromise: "I cannot offer a discount or refund. I can help reschedule, switch to prepaid, or arrange a return.",
    confirm: "Please confirm: {summary}. Reply Yes to proceed.",
    needAddress: "Please share house/flat and street, landmark, city, and 6-digit pincode.",
    needPincode: "Please share a valid 6-digit serviceable pincode to continue.",
    needSlot: "Please choose a date from today to the next 3 days (not Sunday) and morning, afternoon, or evening.",
    resolved: "Done. Your delivery request has been updated."
    ,reminder: "A quick reminder: reply if you would like help with this delivery."
  },
  hinglish: {
    initial: "Delivery complete nahi ho paayi. Date aur morning, afternoon ya evening slot bhejiye; address update, prepaid ya return bhi kar sakte hain.",
    optOut: "Aap opt out ho gaye hain. Hum aage delivery messages nahi bhejenge.",
    close: "Pareshani ke liye maaf kijiye. Main chat close kar raha hoon; zarurat par support team help karegi.",
    redirect: "Main sirf is delivery mein help kar sakta hoon. Reschedule, address update, prepaid ya return chahiye?",
    noPromise: "Main discount ya refund promise nahi kar sakta. Reschedule, prepaid ya return mein help kar sakta hoon.",
    confirm: "Confirm karein: {summary}. Aage badhne ke liye Haan likhein.",
    needAddress: "House/flat aur street, landmark, city aur 6-digit pincode bhejiye.",
    needPincode: "Aage badhne ke liye valid 6-digit serviceable pincode bhejiye.",
    needSlot: "Aaj se agle 3 din tak (Sunday nahi) date aur morning, afternoon ya evening slot chuniye.",
    resolved: "Ho gaya. Aapki delivery request update ho gayi hai."
    ,reminder: "Ek reminder: is delivery mein help chahiye toh reply kijiye."
  },
  hi: {
    initial: "डिलीवरी पूरी नहीं हो सकी। तारीख और सुबह, दोपहर या शाम का स्लॉट भेजें; पता बदलने, प्रीपेड या रिटर्न में भी मदद कर सकते हैं।",
    optOut: "आपको ऑप्ट आउट कर दिया गया है। आगे कोई डिलीवरी संदेश नहीं भेजा जाएगा।",
    close: "असुविधा के लिए क्षमा करें। मैं यह चैट बंद कर रहा हूँ; ज़रूरत पर सहायता टीम मदद करेगी।",
    redirect: "मैं केवल इस डिलीवरी में मदद कर सकता हूँ। क्या आप रीशेड्यूल, पता बदलना, प्रीपेड या रिटर्न चाहते हैं?",
    noPromise: "मैं छूट या रिफंड का वादा नहीं कर सकता। रीशेड्यूल, प्रीपेड या रिटर्न में मदद कर सकता हूँ।",
    confirm: "कृपया पुष्टि करें: {summary}। आगे बढ़ने के लिए हाँ लिखें।",
    needAddress: "कृपया घर/फ्लैट और सड़क, लैंडमार्क, शहर और 6 अंकों का पिनकोड भेजें।",
    needPincode: "आगे बढ़ने के लिए सही 6 अंकों का सेवा-योग्य पिनकोड भेजें।",
    needSlot: "आज से अगले 3 दिनों में (रविवार नहीं) तारीख और सुबह, दोपहर या शाम का स्लॉट चुनें।",
    resolved: "हो गया। आपकी डिलीवरी रिक्वेस्ट अपडेट हो गई है।"
    ,reminder: "एक रिमाइंडर: इस डिलीवरी में मदद चाहिए तो जवाब दें।"
  },
  ta: {
    initial: "டெலிவரியை முடிக்க முடியவில்லை. தேதி மற்றும் காலை, மதியம் அல்லது மாலை நேரத்தை அனுப்புங்கள்; முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரிட்டர்னுக்கும் உதவலாம்.",
    optOut: "நீங்கள் opt out செய்யப்பட்டுள்ளீர்கள். இனி டெலிவரி செய்திகளை அனுப்ப மாட்டோம்.",
    close: "சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை முடிக்கிறேன்; தேவைப்பட்டால் உதவிக்குழு உதவும்.",
    redirect: "இந்த டெலிவரியில் மட்டுமே உதவ முடியும். மறுநேரம், முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரிட்டர்ன் வேண்டுமா?",
    noPromise: "தள்ளுபடி அல்லது ரிஃபண்ட் வாக்குறுதி அளிக்க முடியாது. மறுநேரம், ப்ரீபெய்ட் அல்லது ரிட்டர்னுக்கு உதவலாம்.",
    confirm: "உறுதிப்படுத்தவும்: {summary}. தொடர ஆம் என்று பதிலளிக்கவும்.",
    needAddress: "வீடு/பிளாட் மற்றும் தெரு, லேண்ட்மார்க், நகரம், 6 இலக்க பின்கோடு அனுப்புங்கள்.",
    needPincode: "தொடர சரியான 6 இலக்க சேவை கிடைக்கும் பின்கோடு அனுப்புங்கள்.",
    needSlot: "இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு அல்ல) தேதி மற்றும் காலை, மதியம் அல்லது மாலை நேரத்தைத் தேர்ந்தெடுக்கவும்.",
    resolved: "முடிந்தது. உங்கள் டெலிவரி கோரிக்கை புதுப்பிக்கப்பட்டது."
    ,reminder: "ஒரு நினைவூட்டல்: இந்த டெலிவரியில் உதவி வேண்டுமெனில் பதிலளிக்கவும்."
  }
};

export function messageFor(language: ConversationLanguage, key: CopyKey, replacements: Record<string, string> = {}): string {
  return Object.entries(replacements).reduce(
    (text, [placeholder, value]) => text.replace(`{${placeholder}}`, value),
    copy[language][key]
  );
}

export function openingMessage(language: ConversationLanguage, reason: NdrReason): string {
  if (reason === "ADDRESS_ISSUE") return messageFor(language, "needAddress");
  if (reason === "COD_NOT_READY") return `${messageFor(language, "initial")} Payment can be changed to prepaid.`;
  return messageFor(language, "initial");
}
