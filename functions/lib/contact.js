"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.contactEmailConfig = void 0;
exports.deliverContactMessage = deliverContactMessage;
const node_crypto_1 = require("node:crypto");
const params_1 = require("firebase-functions/params");
const https_1 = require("firebase-functions/v2/https");
const logger = __importStar(require("firebase-functions/logger"));
exports.contactEmailConfig = (0, params_1.defineSecret)('CONTACT_EMAIL_CONFIG');
const EMAIL_ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const WINDOW_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
function getContactFields(value) {
    const input = value;
    if (!input || typeof input !== 'object' ||
        typeof input.email !== 'string' || input.email.length > 254 || !EMAIL_ADDRESS.test(input.email) ||
        typeof input.message !== 'string' || input.message.length > 3000 || !input.message.trim() ||
        (input.name !== undefined && (typeof input.name !== 'string' || input.name.length > 100)) ||
        (input.website !== undefined && typeof input.website !== 'string')) {
        throw new https_1.HttpsError('invalid-argument', 'Enter an email address and a message.');
    }
    return { name: input.name?.trim(), email: input.email, message: input.message.trim(), website: input.website };
}
function getMailConfig() {
    try {
        const config = JSON.parse(exports.contactEmailConfig.value());
        if (typeof config.apiKey === 'string' && config.apiKey.trim() &&
            typeof config.from === 'string' && config.from.trim() &&
            typeof config.to === 'string' && EMAIL_ADDRESS.test(config.to)) {
            return { apiKey: config.apiKey, from: config.from, to: config.to };
        }
    }
    catch {
        // The secret is absent or malformed.
    }
    logger.error('Contact email configuration is missing or invalid.');
    throw new https_1.HttpsError('unavailable', 'Contact email is temporarily unavailable.');
}
async function reserveSend(db, clientKey) {
    const limit = db.collection('contactRateLimits').doc('current');
    const now = Date.now();
    const window = Math.floor(now / WINDOW_MS);
    const day = Math.floor(now / DAY_MS);
    await db.runTransaction(async (transaction) => {
        const previous = (await transaction.get(limit)).data();
        const clients = previous?.window === window ? previous.clients : {};
        const windowCount = previous?.window === window ? previous.windowCount : 0;
        const dayCount = previous?.day === day ? previous.dayCount : 0;
        const clientCount = clients[clientKey] ?? 0;
        if (clientCount >= 3 || windowCount >= 15 || dayCount >= 75) {
            throw new https_1.HttpsError('resource-exhausted', 'Too many contact messages. Please try again later.');
        }
        transaction.set(limit, {
            window,
            day,
            windowCount: windowCount + 1,
            dayCount: dayCount + 1,
            clients: { ...clients, [clientKey]: clientCount + 1 },
        });
    });
}
async function deliverContactMessage(db, data, clientAddress) {
    const { name, email, message, website } = getContactFields(data);
    if (website)
        return { success: true };
    const { apiKey, from, to } = getMailConfig();
    const clientKey = (0, node_crypto_1.createHmac)('sha256', apiKey).update(clientAddress).digest('hex');
    await reserveSend(db, clientKey);
    const body = JSON.stringify({
        from,
        to: [to],
        reply_to: email,
        subject: 'Spotheon contact message',
        text: `From: ${name ? `${name} <${email}>` : email}\n\n${message}`,
    });
    const messageKey = (0, node_crypto_1.createHmac)('sha256', apiKey).update(body).digest('hex');
    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'Idempotency-Key': `contact/${messageKey}`,
            },
            body,
            signal: AbortSignal.timeout(10000),
        });
        if (response.ok)
            return { success: true };
        logger.warn('Contact email provider rejected the request.', { status: response.status });
    }
    catch {
        logger.warn('Contact email provider could not be reached.');
    }
    throw new https_1.HttpsError('unavailable', 'The message could not be sent. Please try again.');
}
//# sourceMappingURL=contact.js.map