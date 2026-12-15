const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema({
  siteName: { type: String, default: 'UniCoach' },
  supportEmail: { type: String, default: 'support@unicoach.com' },
  supportPhone: { type: String, default: '+91 9876543210' },

  // Twilio & Meta WABA
  twilioAccountSid: { type: String, default: '' },
  twilioAuthToken: { type: String, default: '' },
  twilioPhoneNumber: { type: String, default: '' },
  wabaAccessToken: { type: String, default: '' },
  wabaPhoneNumberId: { type: String, default: '' },
  wabaAccountId: { type: String, default: '' },
  wabaSenderNumber: { type: String, default: '' },
  // Embedded Signup ("Connect with Facebook"): Login for Business configuration id, webhook token, connection info
  wabaConfigId: { type: String, default: '' },
  wabaWebhookVerifyToken: { type: String, default: '' },
  wabaDisplayName: { type: String, default: '' },
  wabaConnectedAt: { type: Date },

  // SMTP Email
  smtpHost: { type: String, default: '' },
  smtpPort: { type: Number, default: 587 },
  smtpUser: { type: String, default: '' },
  smtpPass: { type: String, default: '' },
  smtpFrom: { type: String, default: '' },

  // 📸 Meta / Instagram
  metaAppId: { type: String, default: '' },
  metaAppSecret: { type: String, default: '' },
  metaPageAccessToken: { type: String, default: '' },
  instagramAccountId: { type: String, default: '' },

  // ▶️ YouTube
  youtubeApiKey: { type: String, default: '' },
  youtubeClientId: { type: String, default: '' },
  youtubeClientSecret: { type: String, default: '' },

  // 💼 LinkedIn
  linkedinClientId: { type: String, default: '' },
  linkedinClientSecret: { type: String, default: '' },
  linkedinOrgId: { type: String, default: '' },

  // 🐦 Twitter (X)
  twitterApiKey: { type: String, default: '' },
  twitterApiSecret: { type: String, default: '' },
  twitterAccessToken: { type: String, default: '' },
  twitterAccessSecret: { type: String, default: '' },

  // ✈️ Telegram
  telegramBotToken: { type: String, default: '' },
  telegramChatId: { type: String, default: '' },

  // 🔗 Social Webhook Bridge (Buffer / Zapier / Make)
  socialWebhookUrl: { type: String, default: '' },

  // ❓ Quora
  quoraSpaceUrl: { type: String, default: '' },

  // 🤖 AI Caption Assistant Key
  geminiApiKey: { type: String, default: '' },

  // ☁️ Cloudinary Media Storage
  cloudinaryCloudName: { type: String, default: '' },
  cloudinaryApiKey: { type: String, default: '' },
  cloudinaryApiSecret: { type: String, default: '' },

  // 💳 Payment Gateways (Razorpay & PayPal)
  razorpayKeyId: { type: String, default: '' },
  razorpayKeySecret: { type: String, default: '' },
  razorpayWebhookSecret: { type: String, default: '' },
  paypalClientId: { type: String, default: '' },
  paypalClientSecret: { type: String, default: '' },
  paypalMode: { type: String, enum: ['sandbox', 'live'], default: 'sandbox' },

  // Creator programme: when false, nobody new can apply to become a mentor.
  // Mentors already on the platform keep working; only the application door is shut.
  unicoachApplicationsOpen: { type: Boolean, default: true },

  // 📞 AI calls (Bolna agent Riya). The API key and webhook secret stay in the server env.
  aiCall: {
    autoEnabled: { type: Boolean, default: false }, // call every new website lead
    provider: { type: String, enum: ['bolna', 'elevenlabs'], default: 'bolna' }, // who runs Riya
    elevenAgentId: { type: String, default: '' }, // ElevenLabs agent; empty = ELEVENLABS_AGENT_ID
    agentId: { type: String, default: '' }, // outbound agent; empty = BOLNA_AGENT_ID
    fromNumber: { type: String, default: '' }, // caller number; empty = BOLNA_FROM_NUMBER
    windowStartHour: { type: Number, default: 9 }, // IST
    windowEndHour: { type: Number, default: 21 }, // IST
    dailyAutoLimit: { type: Number, default: 100 }, // auto calls per day; manual calls are not counted
  }
}, { timestamps: true });

module.exports = mongoose.model('Settings', settingsSchema);
