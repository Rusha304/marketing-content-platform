import type { DesiredAction } from "@/lib/campaigns/model";
import { sentence, type Words } from "@/lib/ai/mock-words/types";

/**
 * Hindi copy, in the respectful आप form (करें, जानें) and more formal set phrases when formal.
 * Intl writes rupees with Indian grouping ("₹1,29,999") and dates as
 * "31 मार्च 2027". Sentences end with the danda (।).
 */

const HI_CTA: Record<DesiredAction, string> = {
  buy: "अभी खरीदें",
  book: "अभी बुक करें",
  quote: "कोटेशन पाएँ",
  visit: "हमसे मिलने आएँ",
  contact: "संपर्क करें",
  learn_more: "और जानें",
  sign_up: "आज ही साइन अप करें",
};

const HI_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "आज ही ऑर्डर करें",
  book: "अपनी जगह आरक्षित करें",
  quote: "कृपया कोटेशन का अनुरोध करें",
  visit: "आपके आगमन की प्रतीक्षा रहेगी",
  contact: "कृपया हमसे संपर्क करें",
  learn_more: "विस्तृत जानकारी देखें",
  sign_up: "आज ही पंजीकरण करें",
};

const stop = (text: string) => sentence(text, "।");

export const HI: Words = {
  objective: { promotion: "प्रमोशन", launch: "नया लॉन्च", event: "कार्यक्रम", awareness: "ब्रांड जागरूकता" },
  headline: { promotion: "ख़ास ऑफ़र", launch: "कुछ नया", event: "आप आमंत्रित हैं", awareness: "हमसे मिलिए" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `हमें ${name} की घोषणा करते हुए प्रसन्नता है।`,
        launch: `हम सहर्ष प्रस्तुत करते हैं: ${name}।`,
        event: `${name} में आप सादर आमंत्रित हैं।`,
        awareness: `हम आपको ${name} से परिचित कराना चाहते हैं।`,
      }[objective];
    }
    return {
      promotion: `${name}: मौका न चूकें!`,
      launch: `पेश है ${name}।`,
      event: `${name} में आपका स्वागत है!`,
      awareness: `मिलिए ${name} से।`,
    }[objective];
  },
  cta: (action, formal) => (formal ? HI_CTA_FORMAL : HI_CTA)[action],
  ctaLine: (cta, formal) => (formal ? stop(cta) : `${cta}!`),
  ctaAt: (cta, link) => `${cta}: ${link}`,
  keyMessage: (text) => stop(text),
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return stop(subject ? `${subject}: ${value}` : `कीमत: ${value}`);
      case "discount":
        if (!amount) return stop(subject ? `${subject}: ${value}` : `छूट: ${value}`);
        if (formal && !short) return stop(subject ? `${subject}: ${value} की छूट लागू है` : `${value} की छूट लागू है`);
        return stop(subject ? `${subject}: ${value} की छूट` : `${value} की छूट`);
      case "promo_start_date":
        if (short) return stop(`${value} से`);
        if (event) return stop(formal ? `कार्यक्रम ${value} को होगा` : `${value} को मिलिए`);
        return stop(formal ? `ऑफ़र ${value} से शुरू होगा` : `${value} से शुरू`);
      case "promo_end_date":
        if (short) return stop(`${value} तक`);
        if (event) return stop(`कार्यक्रम ${value} तक चलेगा`);
        return stop(formal ? `ऑफ़र ${value} तक मान्य है` : `ऑफ़र ${value} तक`);
      case "feature":
        return stop(subject ? `${subject}: ${value}` : short ? value : `ख़ासियत: ${value}`);
      case "location":
        return stop(`${event ? "स्थान" : "पता"}: ${value}`);
      case "hours":
        return stop(`${short ? "समय" : "खुलने का समय"}: ${value}`);
      case "contact":
        // No danda: it would run into an email address or a phone number.
        return short ? value : `संपर्क: ${value}`;
      case "terms":
        return stop(`शर्तें: ${value}`);
      case "other":
        return stop(subject ? `${subject}: ${value}` : value);
    }
  },
  details: "विवरण",
  reason: {
    price: "किसी स्रोत में कीमत या छूट नहीं दी गई है।",
    discount: "किसी स्रोत में छूट नहीं दी गई है।",
    promo_start_date: "किसी स्रोत में शुरू होने की तारीख़ नहीं है।",
    promo_end_date: "किसी स्रोत में ख़त्म होने की तारीख़ नहीं है।",
    feature: "किसी स्रोत में नई चीज़ का विवरण नहीं है।",
    terms: "किसी स्रोत में ऑफ़र की शर्तें नहीं हैं।",
    contact: "किसी स्रोत में संपर्क का तरीका नहीं है, और अभियान में कोई लिंक नहीं है।",
    location: "किसी स्रोत में स्थान नहीं दिया गया है।",
    hours: "किसी स्रोत में खुलने का समय नहीं दिया गया है।",
    link: "अभियान में लोगों के जाने के लिए कोई लिंक नहीं है।",
  },
};
