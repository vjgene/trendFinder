import FirecrawlApp from "@mendable/firecrawl-js";
import dotenv from "dotenv";
// Removed Together import
import { z } from "zod";
// Removed zodToJsonSchema import since we no longer enforce JSON output via Together

dotenv.config();

// Initialize Firecrawl
const app = new FirecrawlApp({ apiKey: process.env.FIRECRAWL_API_KEY });

// Rate limiting configuration - Firecrawl Free Plan Compliance
const RATE_LIMIT_DELAY = parseInt(process.env.RATE_LIMIT_DELAY_MS || "1000"); // Default 1 second between general requests
const FIRECRAWL_RATE_LIMIT_DELAY = parseInt(process.env.FIRECRAWL_RATE_LIMIT_DELAY_MS || "6000"); // Default 6 seconds for Firecrawl (10/min limit)
const MAX_RETRIES = parseInt(process.env.MAX_RATE_LIMIT_RETRIES || "3"); // Maximum retry attempts for rate limits

/**
 * Utility function to introduce delays between API requests
 */
const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Exponential backoff delay for rate limit retries
 */
const getExponentialBackoffDelay = (retryCount: number): number => {
  return Math.min(2000 * Math.pow(2, retryCount), 30000); // Max 30 seconds
};

/**
 * Retry function with exponential backoff for rate-limited requests
 */
const retryWithBackoff = async <T>(
  operation: () => Promise<T>,
  maxRetries: number = MAX_RETRIES,
  baseDelay: number = 2000
): Promise<T> => {
  let lastError: any;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error: any) {
      lastError = error;

      // Check if it's a rate limit error (429)
      if (error.statusCode === 429 || error.message?.includes('429')) {
        if (attempt < maxRetries) {
          const delayMs = getExponentialBackoffDelay(attempt);
          console.log(`Rate limit hit. Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries + 1})...`);
          await delay(delayMs);
          continue;
        } else {
          console.error(`Max retries (${maxRetries}) exceeded for rate-limited request`);
        }
      }

      // For non-rate-limit errors or if we've exhausted retries, throw immediately
      throw error;
    }
  }

  throw lastError;
};

// 1. Define the schema for our expected JSON
const StorySchema = z.object({
  headline: z.string().describe("Story or post headline"),
  link: z.string().describe("A link to the post or story"),
  date_posted: z.string().describe("The date the story or post was published"),
});

const StoriesSchema = z.object({
  stories: z
    .array(StorySchema)
    .describe("A list of today's AI or LLM-related stories"),
});

// Define the TypeScript type for a story using the schema
type Story = z.infer<typeof StorySchema>;

/**
 * Scrape sources using Firecrawl (for non-Twitter URLs) and the Twitter API.
 * Returns a combined array of story objects.
 */
export async function scrapeSources(
  sources: { identifier: string }[],
): Promise<Story[]> {
  // Explicitly type the stories array so it is Story[]
  const combinedText: { stories: Story[] } = { stories: [] };

  // Configure toggles for scrapers
  const useScrape = true;
  const useTwitter = true;
  const tweetStartTime = new Date(
    Date.now() - 24 * 60 * 60 * 1000,
  ).toISOString();

  for (let i = 0; i < sources.length; i++) {
    const sourceObj = sources[i];
    const source = sourceObj.identifier;

    // --- 1) Handle Twitter/X sources ---
    if (source.includes("x.com")) {
      if (useTwitter) {
        const usernameMatch = source.match(/x\.com\/([^\/]+)/);
        if (!usernameMatch) continue;
        const username = usernameMatch[1];

        // Construct the query and API URL
        const query = `from:${username} has:media -is:retweet -is:reply`;
        const encodedQuery = encodeURIComponent(query);
        const encodedStartTime = encodeURIComponent(tweetStartTime);
        const apiUrl = `https://api.x.com/2/tweets/search/recent?query=${encodedQuery}&max_results=10&start_time=${encodedStartTime}`;

        try {
          const response = await fetch(apiUrl, {
            headers: {
              Authorization: `Bearer ${process.env.X_API_BEARER_TOKEN}`,
            },
          });
          if (!response.ok) {
            throw new Error(
              `Failed to fetch tweets for ${username}: ${response.statusText}`,
            );
          }
          const tweets = await response.json();

          if (tweets.meta?.result_count === 0) {
            console.log(`No tweets found for username ${username}.`);
          } else if (Array.isArray(tweets.data)) {
            console.log(`Tweets found from username ${username}`);
            const stories = tweets.data.map(
              (tweet: any): Story => ({
                headline: tweet.text,
                link: `https://x.com/i/status/${tweet.id}`,
                date_posted: tweetStartTime,
              }),
            );
            combinedText.stories.push(...stories);
          } else {
            console.error("Expected tweets.data to be an array:", tweets.data);
          }
        } catch (error: any) {
          console.error(`Error fetching tweets for ${username}:`, error);
        }

        // Rate limiting delay after Twitter API requests
        if (i < sources.length - 1) {
          console.log(`Rate limiting: waiting ${RATE_LIMIT_DELAY}ms before next request...`);
          await delay(RATE_LIMIT_DELAY);
        }
      }
    }
    // --- 2) Handle all other sources with Firecrawl ---
    else {
      if (useScrape) {
        const currentDate = new Date().toLocaleDateString();
        const promptForFirecrawl = `
Return only today's AI or LLM related story or post headlines and links in JSON format from the page content.
They must be posted today, ${currentDate}. The format should be:
{
  "stories": [
    {
      "headline": "headline1",
      "link": "link1",
      "date_posted": "YYYY-MM-DD"
    },
    ...
  ]
}
If there are no AI or LLM stories from today, return {"stories": []}.

The source link is ${source}.
If a story link is not absolute, prepend ${source} to make it absolute.
Return only pure JSON in the specified format (no extra text, no markdown, no \`\`\`).
        `;
        try {
          // Use retry with exponential backoff for Firecrawl requests
          const scrapeResult = await retryWithBackoff(async () => {
            const result = await app.extract([source], {
              prompt: promptForFirecrawl,
              //schema: StoriesSchema,
            });
            if (!result.success) {
              throw new Error(`Failed to scrape: ${result.error}`);
            }
            return result;
          });

          // Cast the result to our expected type
          const todayStories = scrapeResult.data as { stories: Story[] };
          if (!todayStories || !todayStories.stories) {
            console.error(
              `Scraped data from ${source} does not have a "stories" key.`,
              todayStories,
            );
            continue;
          }
          console.log(
            `Found ${todayStories.stories.length} stories from ${source}`,
          );
          combinedText.stories.push(...todayStories.stories);
        } catch (error: any) {
          if (error.statusCode === 429 || error.message?.includes('429')) {
            console.error(
              `Rate limit exceeded for ${source} after retries. Skipping this source.`,
            );
          } else {
            console.error(`Error scraping source ${source}:`, error);
          }
        }

        // Rate limiting delay after Firecrawl requests (longer delay for Firecrawl)
        if (i < sources.length - 1) {
          console.log(`Rate limiting: waiting ${FIRECRAWL_RATE_LIMIT_DELAY}ms before next request...`);
          await delay(FIRECRAWL_RATE_LIMIT_DELAY);
        }
      }
    }
  }

  console.log("Combined Stories:", combinedText.stories);
  return combinedText.stories;
}
