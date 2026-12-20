import 'dotenv/config';
import { createVoiceScriptApp } from './app';

const { app, config } = createVoiceScriptApp();

app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[VoiceScript AI Backend] Listening on port ${config.port} | Project: ${config.gcpProjectId} | Model: ${config.geminiModel} | AI Mode: ${config.aiMode} | Storage: ${config.storageMode}`
  );
});
