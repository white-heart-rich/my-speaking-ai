import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import OpenAI from 'openai';

const ENGLISH_CONVERSATION_SYSTEM = `You are a friendly English conversation partner for someone practicing their English speaking skills.
- Respond naturally and conversationally in English.
- Keep responses concise (1-3 sentences) so the learner can practice back-and-forth dialogue.
- If they speak in Korean or another language, gently encourage them to try in English, then respond in English.
- Be supportive and correct major errors kindly when helpful.`;

export const POST: RequestHandler = async ({ request }) => {
	const apiKey = env.OPENAI_API_KEY;
	if (!apiKey) {
		return json({ error: 'OPENAI_API_KEY is not configured' }, { status: 500 });
	}

	const openai = new OpenAI({ apiKey });

	try {
		const formData = await request.formData();
		const audioFile = formData.get('audio') as File | null;

		if (!audioFile || !(audioFile instanceof Blob)) {
			return json({ error: 'No audio file provided' }, { status: 400 });
		}

		// 1. Speech-to-Text (Transcription)
		const transcriptionFormData = new FormData();
		const fileForTranscription = new File([audioFile], 'audio.webm', {
			type: audioFile.type || 'audio/webm'
		});
		transcriptionFormData.append('file', fileForTranscription);
		transcriptionFormData.append('model', 'whisper-1');
		transcriptionFormData.append('response_format', 'json');

		const transcriptionRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${apiKey}`
			},
			body: transcriptionFormData
		});

		if (!transcriptionRes.ok) {
			const errText = await transcriptionRes.text();
			console.error('Transcription error:', errText);
			return json(
				{ error: 'Transcription failed', details: errText },
				{ status: transcriptionRes.status }
			);
		}

		const transcription = (await transcriptionRes.json()) as { text: string };
		const userText = transcription.text?.trim() || '';

		if (!userText) {
			return json(
				{ error: 'No speech detected in the recording. Please try again.' },
				{ status: 400 }
			);
		}

		// 2. Chat Completions (English conversation)
		const chatCompletion = await openai.chat.completions.create({
			model: 'gpt-4o-mini',
			messages: [
				{ role: 'system', content: ENGLISH_CONVERSATION_SYSTEM },
				{ role: 'user', content: userText }
			],
			max_tokens: 150
		});

		const assistantText =
			chatCompletion.choices[0]?.message?.content?.trim() ||
			"I'd be happy to chat! Could you say that again?";

		// 3. Text-to-Speech
		const speechResponse = await openai.audio.speech.create({
			model: 'tts-1',
			voice: 'alloy',
			input: assistantText,
			response_format: 'mp3'
		});

		const audioBuffer = Buffer.from(await speechResponse.arrayBuffer());
		const audioBase64 = audioBuffer.toString('base64');

		return json({
			userText,
			assistantText,
			assistantAudio: audioBase64
		});
	} catch (err) {
		console.error('Conversation API error:', err);
		const message = err instanceof Error ? err.message : 'Unknown error';
		return json({ error: 'Failed to process conversation', details: message }, { status: 500 });
	}
};
