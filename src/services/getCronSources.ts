import dotenv from "dotenv";

dotenv.config();

export async function getCronSources(): Promise<{ identifier: string }[]> {
  try {
    console.log("Fetching sources...");

    // Check for required API keys
    const hasXApiKey = !!process.env.X_API_BEARER_TOKEN;
    const hasFirecrawlKey = !!process.env.FIRECRAWL_API_KEY;

    // Define sources based on available API keys
    const sources: { identifier: string }[] = [
      ...(hasFirecrawlKey
        ? [
            { identifier: "https://www.firecrawl.dev/blog" },
            { identifier: "https://openai.com/news/" },
            { identifier: "https://www.anthropic.com/news" },
            { identifier: "https://news.ycombinator.com/" },
            {
              identifier:
                "https://www.reuters.com/technology/artificial-intelligence/",
            },
            { identifier: "https://simonwillison.net/" },
            { identifier: "https://buttondown.com/ainews/archive/" },
            // 🔥 New additions
            { identifier: "https://github.com/trending" },
            { identifier: "https://explodingtopics.com/blog/market-analysis-tools" },
            { identifier: "https://www.hyperline.co/resources/blog/monetization-strategy-best-models-tools" },
            { identifier: "https://bluebik.com/insight/data-monetization-trends/" },
            // Market Analysis Tools
            { identifier: "https://www.semrush.com/blog/" },
            { identifier: "https://www.cbinsights.com/research/" },
            { identifier: "https://www.owler.com/blog/" },
            { identifier: "https://www.junglescout.com/blog/" },
            { identifier: "https://www.crayon.co/blog/" },
            { identifier: "https://www.brandwatch.com/blog/" },
            { identifier: "https://www.remesh.ai/resources/" },
            { identifier: "https://www.respondent.io/blog/" }
          ]
        : []),
      ...(hasXApiKey ? [{ identifier: "https://x.com/skirano" }] : []),
    ];

    // Return the full objects instead of mapping to strings
    return sources;
  } catch (error) {
    console.error(error);
    return [];
  }
}
