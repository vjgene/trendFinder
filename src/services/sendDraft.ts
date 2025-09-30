import axios from 'axios';
import dotenv from 'dotenv';
dotenv.config();

// Discord configuration
const DISCORD_MESSAGE_LIMIT = 2000;
const MAX_DISCORD_RETRIES = 3;

/**
 * Validates Discord webhook URL format
 */
const isValidDiscordWebhookUrl = (url: string): boolean => {
  return /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url);
};

/**
 * Splits content into chunks that fit Discord's message limit
 */
const splitContentForDiscord = (content: string): string[] => {
  if (content.length <= DISCORD_MESSAGE_LIMIT) {
    return [content];
  }

  const chunks: string[] = [];
  let remainingContent = content;

  while (remainingContent.length > 0) {
    if (remainingContent.length <= DISCORD_MESSAGE_LIMIT) {
      chunks.push(remainingContent);
      break;
    }

    // Find the last complete sentence within the limit
    let chunk = remainingContent.substring(0, DISCORD_MESSAGE_LIMIT - 3);
    const lastSentenceEnd = Math.max(
      chunk.lastIndexOf('.'),
      chunk.lastIndexOf('!'),
      chunk.lastIndexOf('?')
    );

    if (lastSentenceEnd > DISCORD_MESSAGE_LIMIT * 0.7) {
      // Use the complete sentence
      chunk = remainingContent.substring(0, lastSentenceEnd + 1);
    } else {
      // Split at word boundary if no good sentence break found
      const lastSpace = chunk.lastIndexOf(' ');
      if (lastSpace > DISCORD_MESSAGE_LIMIT * 0.8) {
        chunk = remainingContent.substring(0, lastSpace);
      } else {
        chunk = remainingContent.substring(0, DISCORD_MESSAGE_LIMIT);
      }
    }

    chunks.push(chunk);
    remainingContent = remainingContent.substring(chunk.length).trim();
  }

  return chunks;
};

/**
 * Exponential backoff delay for Discord retries
 */
const getDiscordBackoffDelay = (retryCount: number): number => {
  return Math.min(1000 * Math.pow(2, retryCount), 10000); // Max 10 seconds
};

/**
 * Retry function with exponential backoff for Discord requests
 */
const retryDiscordRequest = async <T>(
  operation: () => Promise<T>,
  maxRetries: number = MAX_DISCORD_RETRIES
): Promise<T> => {
  let lastError: any;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error: any) {
      lastError = error;

      // Check if it's a rate limit or server error that might benefit from retry
      if (error.response?.status >= 500 || error.response?.status === 429) {
        if (attempt < maxRetries) {
          const delayMs = getDiscordBackoffDelay(attempt);
          console.log(`Discord API error (${error.response?.status}). Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries + 1})...`);
          await new Promise(resolve => setTimeout(resolve, delayMs));
          continue;
        }
      }

      // For client errors (4xx except 429) or if we've exhausted retries, throw immediately
      throw error;
    }
  }

  throw lastError;
};

async function sendDraftToDiscord(draft_post: string) {
  try {
    const webhookUrl = process.env.DISCORD_WEBHOOK_URL || '';

    // Validate webhook URL
    if (!webhookUrl) {
      throw new Error('DISCORD_WEBHOOK_URL environment variable is not set');
    }

    if (!isValidDiscordWebhookUrl(webhookUrl)) {
      throw new Error(`Invalid Discord webhook URL format: ${webhookUrl}`);
    }

    // Split content into chunks that fit Discord's limit
    const originalLength = draft_post.length;
    const contentChunks = splitContentForDiscord(draft_post);

    console.log(`Splitting ${originalLength} character message into ${contentChunks.length} parts for Discord`);

    let totalSent = 0;
    const responses = [];

    // Send each chunk as a separate message
    for (let i = 0; i < contentChunks.length; i++) {
      const chunk = contentChunks[i];
      const isLastChunk = i === contentChunks.length - 1;

      // Send with retry logic
      const response = await retryDiscordRequest(async () => {
        return await axios.post(
          webhookUrl,
          {
            content: chunk,
            flags: 4 // SUPPRESS_EMBEDS
          },
          {
            headers: {
              'Content-Type': 'application/json',
            },
            timeout: 10000, // 10 second timeout
          }
        );
      });

      responses.push(response);
      totalSent += chunk.length;

      // Add a small delay between messages (except for the last one)
      if (!isLastChunk) {
        const delayMs = 1000; // 1 second delay between parts
        console.log(`Waiting ${delayMs}ms before sending next part...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }

    return `Success sending draft to Discord webhook at ${new Date().toISOString()} (${totalSent} chars in ${contentChunks.length} parts)`;
  } catch (error: any) {
    console.error('Error sending draft to Discord webhook:');
    if (error.response) {
      console.error(`Status: ${error.response.status}`);
      console.error(`Data:`, error.response.data);
    } else {
      console.error(`Message: ${error.message}`);
    }
    throw error;
  }
}

async function sendDraftToSlack(draft_post: string) {
  try {
    const webhookUrl = process.env.SLACK_WEBHOOK_URL || '';

    // Validate webhook URL
    if (!webhookUrl) {
      throw new Error('SLACK_WEBHOOK_URL environment variable is not set');
    }

    if (!webhookUrl.includes('hooks.slack.com')) {
      throw new Error(`Invalid Slack webhook URL format: ${webhookUrl}`);
    }

    // Send with retry logic for Slack as well
    const response = await retryDiscordRequest(async () => {
      return await axios.post(
        webhookUrl,
        {
          text: draft_post,
        },
        {
          headers: {
            'Content-Type': 'application/json',
          },
          timeout: 10000, // 10 second timeout
        }
      );
    });

    return `Success sending draft to Slack webhook at ${new Date().toISOString()}`;
  } catch (error: any) {
    console.error('Error sending draft to Slack webhook:');
    if (error.response) {
      console.error(`Status: ${error.response.status}`);
      console.error(`Data:`, error.response.data);
    } else {
      console.error(`Message: ${error.message}`);
    }
    throw error;
  }
}

export async function sendDraft(draft_post: string) {
  const notificationDriver = process.env.NOTIFICATION_DRIVER?.toLowerCase();

  switch (notificationDriver) {
    case 'slack':
      return sendDraftToSlack(draft_post);
    case 'discord':
      return sendDraftToDiscord(draft_post);
    default:
      throw new Error(`Unsupported notification driver: ${notificationDriver}`);
  }
}