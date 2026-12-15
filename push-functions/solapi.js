'use strict';

const { createHmac, randomBytes } = require('node:crypto');

const templateIdFields = {
  verification: 'verificationTemplateId',
  assignment: 'assignmentTemplateId',
  reminder: 'reminderTemplateId'
};
const variableToken = /^#\{[^{}]+\}$/;

function settings(value = process.env.PLANNER_SOLAPI, templateOverrides = process.env.PLANNER_SOLAPI_TEMPLATES) {
  let config;
  try {
    config = typeof value === 'string' ? JSON.parse(value) : value;
  } catch { return null; }
  if (!config || !/^[a-z0-9_-]+$/i.test(config.apiKey || '') ||
      typeof config.apiSecret !== 'string' || !config.apiSecret || !/^[a-z0-9_-]+$/i.test(config.pfId || '')) return null;
  if (!templateOverrides) return config;

  try {
    const overrides = JSON.parse(templateOverrides);
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Invalid template settings');
    const result = { ...config, templateOptions: {} };
    for (const [kind, template] of Object.entries(overrides)) {
      if (!Object.hasOwn(templateIdFields, kind) || typeof template?.id !== 'string' || !/^KA01TP[a-z0-9]+$/i.test(template.id) ||
          Object.hasOwn(result.templateOptions, template.id) ||
          (template.title !== undefined && typeof template.title !== 'string') ||
          (template.bodyVariables !== undefined && (!Array.isArray(template.bodyVariables) ||
            template.bodyVariables.some(name => typeof name !== 'string' || !variableToken.test(name)))) ||
          (template.linkVariables !== undefined && (!template.linkVariables || typeof template.linkVariables !== 'object' ||
            Array.isArray(template.linkVariables) || Object.entries(template.linkVariables).some(([name, value]) =>
              !variableToken.test(name) || typeof value !== 'string' || !value.trim()))) ||
          (template.buttons !== undefined && !Array.isArray(template.buttons))) throw new Error('Invalid template settings');
      result[templateIdFields[kind]] = template.id;
      result.templateOptions[template.id] = template;
    }
    return result;
  } catch {
    console.warn('Haru SOLAPI template overrides are invalid');
    return config;
  }
}

async function sendAlimtalk(config, to, templateId, variables, fetcher = fetch) {
  const template = config.templateOptions?.[templateId];
  const kakaoOptions = { pfId: config.pfId, templateId, disableSms: true, variables };
  const valueOf = name => {
    if (!Object.hasOwn(variables, name)) throw new Error('Alimtalk variable is missing');
    return variables[name];
  };
  if (template?.bodyVariables) {
    if (template.bodyVariables.length) {
      kakaoOptions.variables = Object.fromEntries(template.bodyVariables.map(name => [name, valueOf(name)]));
    } else {
      delete kakaoOptions.variables;
    }
  }
  if (template?.linkVariables) kakaoOptions.variables = { ...kakaoOptions.variables, ...template.linkVariables };
  if (template?.title) kakaoOptions.title = template.title.replace(/#\{[^{}]+\}/g, valueOf);
  if (template?.buttons) kakaoOptions.buttons = template.buttons;

  const date = new Date().toISOString();
  const salt = randomBytes(16).toString('hex');
  const signature = createHmac('sha256', config.apiSecret).update(date + salt).digest('hex');
  const response = await fetcher('https://api.solapi.com/messages/v4/send-many/detail', {
    method: 'POST',
    headers: {
      Authorization: `HMAC-SHA256 apiKey=${config.apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ showMessageList: true, messages: [{ to, type: 'ATA', kakaoOptions }] }),
    signal: AbortSignal.timeout(8000)
  });
  const result = await response.json().catch(() => null);
  const accepted = result?.messageList?.[0];
  if (!response.ok || result?.failedMessageList?.length || !accepted?.messageId ||
      (accepted.statusCode && String(accepted.statusCode) !== '2000')) {
    const failure = result?.failedMessageList?.[0];
    const code = String(failure?.statusCode || result?.errorCode || accepted?.statusCode || '');
    console.warn('Haru SOLAPI Alimtalk request rejected', {
      templateId,
      httpStatus: response.status,
      providerCode: /^(?:\d{4}|[A-Za-z][A-Za-z_]{1,63})$/.test(code) ? code : 'unknown'
    });
    throw new Error('Alimtalk request was not accepted');
  }
  return accepted.messageId;
}

module.exports = { settings, sendAlimtalk };
