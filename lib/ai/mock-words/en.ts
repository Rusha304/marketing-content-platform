import type { DesiredAction } from "@/lib/campaigns/model";
import { sentence, type Words } from "@/lib/ai/mock-words/types";

/** English copy. */
const EN_CTA: Record<DesiredAction, string> = {
  buy: "Shop now",
  book: "Book now",
  quote: "Get a quote",
  visit: "Come visit us",
  contact: "Get in touch",
  learn_more: "Learn more",
  sign_up: "Sign up today",
};

const EN_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "Order today",
  book: "Reserve your place",
  quote: "Request a quote",
  visit: "We look forward to your visit",
  contact: "Please get in touch",
  learn_more: "Find out more",
  sign_up: "Register today",
};

export const EN: Words = {
  objective: { promotion: "Promotion", launch: "Product launch", event: "Event", awareness: "Brand awareness" },
  headline: { promotion: "A special offer", launch: "Something new", event: "You're invited", awareness: "Get to know us" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `We are pleased to announce ${name}.`,
        launch: `We are pleased to introduce ${name}.`,
        event: `You are cordially invited to ${name}.`,
        awareness: `We would like to introduce ${name}.`,
      }[objective];
    }
    return {
      promotion: `${name}: don't miss out!`,
      launch: `Introducing ${name}.`,
      event: `You're invited to ${name}!`,
      awareness: `Meet ${name}.`,
    }[objective];
  },
  cta: (action, formal) => (formal ? EN_CTA_FORMAL : EN_CTA)[action],
  ctaLine: (cta, formal) => `${cta}${formal ? "." : "!"}`,
  // No full stop after a link: it would read as part of the address.
  ctaAt: (cta, link) => `${cta} at ${link}`,
  keyMessage: (text) => sentence(text),
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return sentence(subject ? `${subject}${short ? "" : ":"} ${value}` : `Price: ${value}`);
      case "discount":
        if (!amount) return sentence(subject ? `${subject}: ${value}` : `Discount: ${value}`);
        if (formal && !short) return sentence(subject ? `${subject}: a ${value} discount` : `A ${value} discount applies`);
        return sentence(subject ? `${subject}: ${value} off` : `Save ${value}`);
      case "promo_start_date":
        if (short) return sentence(`From ${value}`);
        if (event) return sentence(formal ? `The event takes place on ${value}` : `Join us on ${value}`);
        return sentence(formal ? `The offer begins on ${value}` : `Starts ${value}`);
      case "promo_end_date":
        if (short) return sentence(`Until ${value}`);
        if (event) return sentence(formal ? `The event runs until ${value}` : `Runs until ${value}`);
        return sentence(formal ? `The offer is valid until ${value}` : `Offer ends ${value}`);
      case "feature":
        return sentence(subject ? `${subject}: ${value}` : short ? value : `${formal ? "Highlights" : "What's new"}: ${value}`);
      case "location":
        return sentence(short ? `At ${value}` : formal ? `Location: ${value}` : event ? `Where: ${value}` : `Find us at ${value}`);
      case "hours":
        return sentence(`${short ? "Hours" : "Opening hours"}: ${value}`);
      case "contact":
        // No full stop: it would run into an email address or a phone number.
        return short ? value : `${formal ? "Enquiries" : "Contact"}: ${value}`;
      case "terms":
        return sentence(`${short ? "T&Cs" : formal ? "Terms and conditions" : "Terms"}: ${value}`);
      case "other":
        return sentence(subject ? `${subject}: ${value}` : value);
    }
  },
  details: "The details",
  reason: {
    price: "No source gives a price or a discount.",
    discount: "No source gives the discount.",
    promo_start_date: "No source gives the start date.",
    promo_end_date: "No source gives the end date.",
    feature: "No source describes what is new.",
    terms: "No source gives the terms of the offer.",
    contact: "No source gives a way to get in touch, and the campaign has no link.",
    location: "No source gives the location.",
    hours: "No source gives the opening hours.",
    link: "The campaign has no link for people to follow.",
  },
};
