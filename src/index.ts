import { handleCron } from "./controllers/cron"
import cron from 'node-cron';
import dotenv from 'dotenv';

dotenv.config();

async function main() {
  console.log(`Starting process to generate draft...`);
  await handleCron();
}
main();


// Cron job runs daily at 5:00 PM UTC
cron.schedule(`0 17 * * *`, async () => {
  console.log(`Starting process to generate draft...`);
  await handleCron();
});