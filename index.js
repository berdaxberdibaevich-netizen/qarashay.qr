import { existsSync } from 'node:fs';
import { config, createApp } from './server.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const cfg = config();
if (!cfg.kassaPin) {
  console.error('KASSA_PIN is empty: set it in .env (see .env.example) or in the host settings before starting.');
  process.exit(1);
}
const { app, methods } = createApp(cfg);

app.listen(cfg.port, '0.0.0.0', () => {
  console.log(`QARASHAY is running
  Menu (this computer):  http://localhost:${cfg.port}/?t=1
  Menu (public / Wi-Fi): ${cfg.publicUrl}/?t=1
  Kassa:                 ${cfg.publicUrl}/kassa
  QR codes:              ${cfg.publicUrl}/qr
  Payments:              Payme ${methods.payme}, Click ${methods.click}`);
  if (methods.payme === 'demo' || methods.click === 'demo') {
    console.log('  WARNING: demo payments are on (DEMO_PAYMENTS=1): no money is taken. Turn off before opening to customers.');
  }
});
