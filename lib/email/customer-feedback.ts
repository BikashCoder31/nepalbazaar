import { env } from 'cloudflare:workers';

import {
  createCustomerFeedbackEmail,
  type CustomerFeedback,
} from '@/lib/feedback/customer-feedback';

type EmailService = {
  configured?: boolean;
  send(message: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<void>;
};

type FeedbackEmailEnvironment = {
  APP_ORIGIN?: string;
  FEEDBACK_RECIPIENT?: string;
  EMAIL?: EmailService;
  EMAIL_DELIVERY_CONFIGURED?: string;
};


/** Raised only before the external transport is invoked. */
export class FeedbackDeliveryUnavailableError extends Error {}

export async function sendCustomerFeedbackEmail(
  feedback: CustomerFeedback,
): Promise<void> {
  const current = env as unknown as FeedbackEmailEnvironment;
  if (
    !current.EMAIL ||
    (current.EMAIL_DELIVERY_CONFIGURED !== 'true' &&
      current.EMAIL.configured !== true)
  ) {
    throw new FeedbackDeliveryUnavailableError('Email delivery is not configured.');
  }

  const recipient = current.APP_ORIGIN === 'https://staging.hastabazaar.com'
    ? 'qa-staging@hastabazaar.com'
    : current.FEEDBACK_RECIPIENT;
  if (!recipient || !/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(recipient)) {
    throw new FeedbackDeliveryUnavailableError('Set one feedback email address before sending.');
  }
  await current.EMAIL.send({
    to: recipient,
    ...createCustomerFeedbackEmail(feedback, new Date()),
  });
}
