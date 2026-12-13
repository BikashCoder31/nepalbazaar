export const stagingMailOrigin = 'https://staging.hastabazaar.com';
export const numberedSellerAliasesSetting = 'SMTP_STAGING_NUMBERED_SELLER_ALIASES';

/** @param {Record<string, string | undefined>} environment */
export function numberedSellerAliasesEnabled(environment) {
  return environment.APP_ORIGIN === stagingMailOrigin && environment[numberedSellerAliasesSetting] === 'true';
}

/** @param {string} recipient Normalized SMTP destination */
export function isNumberedSellerAlias(recipient) {
  return /^qa-staging\+seller-[0-9]{1,12}@hastabazaar\.com$/.test(recipient);
}

export const numberedAccountAliasesSetting = 'SMTP_STAGING_NUMBERED_ACCOUNT_ALIASES';

/** @param {Record<string, string | undefined>} environment */
export function numberedAccountAliasesEnabled(environment) {
  return environment.APP_ORIGIN === stagingMailOrigin && environment[numberedAccountAliasesSetting] === 'true';
}

/**
 * Only the single QA mailbox can receive these addresses. A tag never grants a role.
 * @param {string} recipient Normalized destination
 * @param {Record<string, string | undefined>} environment
 */
export function isAllowedStagingAlias(recipient, environment) {
  if (numberedSellerAliasesEnabled(environment) && isNumberedSellerAlias(recipient)) return true;
  return numberedAccountAliasesEnabled(environment) &&
    /^qa-staging\+(?:seller|customer|buyer|admin)-[0-9]{1,44}@hastabazaar\.com$/.test(recipient);
}

export const stagingQaEmailQueueFromSetting = 'STAGING_QA_EMAIL_QUEUE_FROM';

/** @param {string | undefined} value @param {string | undefined} origin */
export function readStagingQaEmailQueueFrom(value, origin, now = Date.now()) {
  if (value === undefined) return null;
  const from = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (origin !== stagingMailOrigin || !Number.isSafeInteger(from) || from < 1 || from > now) {
    throw new Error('The staging QA mail cutoff must be a valid past timestamp on staging.');
  }
  return from;
}
