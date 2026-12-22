import { api, body, json } from '@/http/api';
import { demoVoiceRequest } from '@/http/schemas';
import { normalizeLanguage } from '@/language';

export const POST = api(async ({ request, config, db, businessId, speech }) => {
  if (config.APP_MODE !== 'demo') return json(403, { error: 'Browser voice capture is available only in demo mode.' });
  if (config.STT_PROVIDER === 'mock') return json(422, { error: 'The mock speech provider only accepts sample transcripts. Configure a speech-to-text provider to transcribe microphone recordings.' });
      const input=demoVoiceRequest(config.MAX_AUDIO_BYTES).parse(await body(request,Math.ceil(config.MAX_AUDIO_BYTES*1.4)+2048));
      if(input.audioBase64.length%4!==0||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.audioBase64)){
        return json(400,{error:'Audio data is not valid base64.'});
      }
      const audio=Buffer.from(input.audioBase64,'base64');
      if(!audio.byteLength||audio.byteLength>config.MAX_AUDIO_BYTES){return json(413,{error:'Audio is empty or exceeds the configured size limit.'});}
      try{
        const preferences=await db().query<{preferred_language:string}>('SELECT preferred_language FROM businesses WHERE id=$1',[businessId]);
        const preferredLanguage=normalizeLanguage(preferences.rows[0]?.preferred_language);
        const speechHint=preferredLanguage==='skr'||preferredLanguage==='bal'?preferredLanguage:'unknown';
        const result=await speech.transcribe(audio,input.mimeType,speechHint);
        return json(200,{transcript:result.text,language:result.language,stored:false});
      }catch(error){
        const language=error instanceof Error?error.message.match(/coverage for ([a-z-]+)/i)?.[1]:undefined;
        const name=language==='skr'?'Saraiki':language==='bal'?'Balochi':undefined;
        const message=name?`The configured speech provider has no verified ${name} coverage. Send this instruction as text instead.`
          :'Speech transcription failed. No message was recorded; try again or type the transcript.';
        return json(422,{error:message});
      }
});
