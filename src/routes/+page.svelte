<script>
	import { onMount } from 'svelte';

	let mediaRecorder = $state(null);
	let audioChunks = [];
	let audioBlob = $state(null);
	let audioUrl = $state(null);
	let isRecording = $state(false);
	let isPaused = $state(false);
	let recordingTime = $state(0);
	let timerInterval = $state(null);
	let errorMessage = $state('');
	let isPlaying = $state(false);
	let audioElement = $state(null);
	let canvasEl = $state(null);
	let audioContext = null;
	let analyser = null;
	let stream = null;
	let animationId = null;

	onMount(() => {
		if (canvasEl) clearWaveform();
		return () => {
			if (timerInterval) clearInterval(timerInterval);
			if (audioUrl) URL.revokeObjectURL(audioUrl);
			if (animationId) cancelAnimationFrame(animationId);
			if (audioContext) audioContext.close();
		};
	});

	async function startRecording() {
		errorMessage = '';
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			audioContext = new (window.AudioContext || window.webkitAudioContext)();
			analyser = audioContext.createAnalyser();
			analyser.fftSize = 256;
			analyser.smoothingTimeConstant = 0.8;
			const source = audioContext.createMediaStreamSource(stream);
			source.connect(analyser);

			mediaRecorder = new MediaRecorder(stream);
			audioChunks = [];
			mediaRecorder.ondataavailable = (event) => {
				if (event.data.size > 0) audioChunks.push(event.data);
			};

			mediaRecorder.onstop = () => {
				stream?.getTracks().forEach((track) => track.stop());
				if (animationId) {
					cancelAnimationFrame(animationId);
					animationId = null;
				}
				if (audioChunks.length > 0) {
					const blob = new Blob(audioChunks, { type: 'audio/webm' });
					if (audioUrl) URL.revokeObjectURL(audioUrl);
					audioBlob = blob;
					audioUrl = URL.createObjectURL(blob);
					drawWaveformFromBlob(blob);
				} else {
					clearWaveform();
				}
			};

			mediaRecorder.start(100);
			isRecording = true;
			isPaused = false;
			recordingTime = 0;
			timerInterval = setInterval(() => (recordingTime += 1), 1000);
			drawRealtimeWaveform();
		} catch (err) {
			errorMessage =
				err.name === 'NotAllowedError'
					? '마이크 접근 권한이 필요합니다.'
					: `녹음 시작 실패: ${err.message}`;
		}
	}

	function drawRealtimeWaveform() {
		if (!canvasEl || !analyser) return;

		const canvas = canvasEl;
		const ctx = canvas.getContext('2d');
		const bufferLength = analyser.frequencyBinCount;
		const dataArray = new Uint8Array(bufferLength);
		const W = canvas.width;
		const H = canvas.height;
		const centerY = H / 2;

		function draw() {
			if (!isRecording || !analyser) return;
			animationId = requestAnimationFrame(draw);
			analyser.getByteTimeDomainData(dataArray);

			ctx.fillStyle = 'rgba(18, 18, 26, 1)';
			ctx.fillRect(0, 0, W, H);

			ctx.strokeStyle = '#ef4444';
			ctx.lineWidth = 2;
			ctx.beginPath();

			const sliceWidth = W / bufferLength;
			let x = 0;

			for (let i = 0; i < bufferLength; i++) {
				const v = dataArray[i] / 128;
				const y = (v * centerY) / 2 + centerY;
				if (i === 0) ctx.moveTo(x, y);
				else ctx.lineTo(x, y);
				x += sliceWidth;
			}

			ctx.lineTo(W, centerY);
			ctx.stroke();
		}

		draw();
	}

	async function drawWaveformFromBlob(blob) {
		if (!canvasEl || !blob) return;

		try {
			const arrayBuffer = await blob.arrayBuffer();
			const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
			const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
			audioCtx.close();

			const canvas = canvasEl;
			const cctx = canvas.getContext('2d');
			const data = audioBuffer.getChannelData(0);
			const W = canvas.width;
			const H = canvas.height;
			const centerY = H / 2;
			const step = Math.ceil(data.length / W);
			const amp = H / 4;

			cctx.fillStyle = 'rgba(18, 18, 26, 1)';
			cctx.fillRect(0, 0, W, H);

			cctx.strokeStyle = '#a78bfa';
			cctx.lineWidth = 1.5;
			cctx.beginPath();

			for (let i = 0; i < W; i++) {
				const idx = Math.floor((i / W) * data.length);
				const v = data[idx] ?? 0;
				const y = centerY - v * amp;
				if (i === 0) cctx.moveTo(i, y);
				else cctx.lineTo(i, y);
			}

			cctx.stroke();
		} catch {
			clearWaveform();
		}
	}

	function clearWaveform() {
		if (!canvasEl) return;
		const ctx = canvasEl.getContext('2d');
		ctx.fillStyle = 'rgba(18, 18, 26, 1)';
		ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);
	}

	function stopRecording() {
		if (mediaRecorder && isRecording) {
			mediaRecorder.stop();
			isRecording = false;
			if (timerInterval) {
				clearInterval(timerInterval);
				timerInterval = null;
			}
		}
	}

	function handleRecordClick() {
		if (isRecording) stopRecording();
		else startRecording();
	}

	function handleFileUpload(event) {
		errorMessage = '';
		const file = event.target.files?.[0];
		if (file) {
			if (!file.type.startsWith('audio/')) {
				errorMessage = '오디오 파일만 업로드할 수 있습니다.';
				return;
			}
			audioBlob = file;
			if (audioUrl) URL.revokeObjectURL(audioUrl);
			audioUrl = URL.createObjectURL(file);
			drawWaveformFromBlob(file);
		}
		event.target.value = '';
	}

	function formatTime(seconds) {
		const m = Math.floor(seconds / 60);
		const s = seconds % 60;
		return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
	}

	let conversationLoading = $state(false);
	let userText = $state('');
	let assistantText = $state('');
	let assistantAudioUrl = $state('');
	let conversationError = $state('');
	let responseAudioEl = $state(null);

	function handlePlayEnded() {
		isPlaying = false;
	}

	async function startEnglishConversation() {
		if (!audioBlob) return;
		conversationError = '';
		conversationLoading = true;
		userText = '';
		assistantText = '';
		if (assistantAudioUrl) {
			URL.revokeObjectURL(assistantAudioUrl);
			assistantAudioUrl = '';
		}

		try {
			const formData = new FormData();
			const file = new File([audioBlob], 'audio.webm', { type: audioBlob.type || 'audio/webm' });
			formData.append('audio', file);

			const res = await fetch('/api/conversation', {
				method: 'POST',
				body: formData
			});

			const data = await res.json();

			if (!res.ok) {
				conversationError = data.error || data.details || '요청에 실패했습니다.';
				return;
			}

			userText = data.userText ?? '';
			assistantText = data.assistantText ?? '';
			if (data.assistantAudio) {
				const binary = atob(data.assistantAudio);
				const bytes = new Uint8Array(binary.length);
				for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
				const blob = new Blob([bytes], { type: 'audio/mpeg' });
				if (assistantAudioUrl) URL.revokeObjectURL(assistantAudioUrl);
				assistantAudioUrl = URL.createObjectURL(blob);
			}
		} catch (err) {
			conversationError = err instanceof Error ? err.message : '네트워크 오류가 발생했습니다.';
		} finally {
			conversationLoading = false;
		}
	}

	function resetRecording() {
		if (audioUrl) URL.revokeObjectURL(audioUrl);
		if (assistantAudioUrl) URL.revokeObjectURL(assistantAudioUrl);
		audioUrl = null;
		audioBlob = null;
		assistantAudioUrl = '';
		userText = '';
		assistantText = '';
		recordingTime = 0;
		clearWaveform();
	}
</script>

<svelte:head>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<div class="page">
	<div class="container">
		{#if errorMessage}
			<div class="error-box" role="alert">
				<svg class="error-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<circle cx="12" cy="12" r="10" />
					<line x1="12" y1="8" x2="12" y2="12" />
					<line x1="12" y1="16" x2="12.01" y2="16" />
				</svg>
				{errorMessage}
			</div>
		{/if}

		<!-- 녹음 버튼 -->
		<div class="record-button-wrap">
			<button
				class="record-btn"
				class:recording={isRecording}
				onclick={handleRecordClick}
				title={isRecording ? '녹음 중지' : '녹음'}
			>
				{#if isRecording}
					<svg class="record-btn-icon stop" viewBox="0 0 24 24" fill="currentColor">
						<rect x="6" y="6" width="12" height="12" rx="2" />
					</svg>
				{:else}
					<span class="record-btn-text">녹음</span>
				{/if}
			</button>
			{#if isRecording}
				<span class="record-time">{formatTime(recordingTime)}</span>
			{/if}
		</div>

		<!-- Waveform 영역 -->
		<div class="waveform-area">
			<canvas
				bind:this={canvasEl}
				class="waveform-canvas"
				width={400}
				height={120}
			></canvas>
		</div>

		<!-- 파일 업로드 링크 -->
		<label class="upload-link" for="file-input">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
				<polyline points="17 8 12 3 7 8" />
				<line x1="12" y1="3" x2="12" y2="15" />
			</svg>
			파일 업로드
		</label>
		<input id="file-input" type="file" accept="audio/*" onchange={handleFileUpload} class="file-input" />

		{#if audioUrl}
			<button
				class="btn btn-conversation"
				onclick={startEnglishConversation}
				disabled={conversationLoading}
				title="녹음한 음성으로 영어 회화 연습"
			>
				{#if conversationLoading}
					<span class="spinner"></span>
					처리 중...
				{:else}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
						<path d="M19 10v2a7 7 0 0 1-14 0v-2" />
						<line x1="12" y1="19" x2="12" y2="22" />
						<line x1="8" y1="22" x2="16" y2="22" />
					</svg>
					영어 회화
				{/if}
			</button>

			{#if conversationError}
				<div class="conversation-error">{conversationError}</div>
			{/if}

			{#if userText || assistantText}
				<div class="conversation-result">
					{#if userText}
						<div class="conv-bubble user">
							<span class="conv-label">나</span>
							<p>{userText}</p>
						</div>
					{/if}
					{#if assistantText}
						<div class="conv-bubble assistant">
							<span class="conv-label">AI</span>
							<p>{assistantText}</p>
							{#if assistantAudioUrl}
								<button
									class="btn-play-tts"
									onclick={() => responseAudioEl?.play()}
									title="음성 재생"
								>
									<svg viewBox="0 0 24 24" fill="currentColor">
										<polygon points="5 3 19 12 5 21 5 3" />
									</svg>
									재생
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{/if}

			<div class="playback-controls">
				<button
					class="btn btn-play"
					onclick={() => {
						if (audioElement) (isPlaying ? audioElement.pause() : audioElement.play());
					}}
					title={isPlaying ? '일시 정지' : '재생'}
				>
					{#if isPlaying}
						<svg viewBox="0 0 24 24" fill="currentColor">
							<rect x="6" y="4" width="4" height="16" />
							<rect x="14" y="4" width="4" height="16" />
						</svg>
						일시 정지
					{:else}
						<svg viewBox="0 0 24 24" fill="currentColor">
							<polygon points="5 3 19 12 5 21 5 3" />
						</svg>
						재생
					{/if}
				</button>
				<button class="btn btn-reset" onclick={resetRecording} title="다시 녹음">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<polyline points="1 4 1 10 7 10" />
						<path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
					</svg>
					다시 녹음
				</button>
			</div>
		{/if}
	</div>

	<audio
		bind:this={audioElement}
		src={audioUrl ?? undefined}
		onended={handlePlayEnded}
		onplay={() => (isPlaying = true)}
		onpause={() => (isPlaying = false)}
	></audio>
	{#if assistantAudioUrl}
		<audio bind:this={responseAudioEl} src={assistantAudioUrl}></audio>
	{/if}
</div>

<style>
	.page {
		min-height: 100vh;
		background: linear-gradient(165deg, #0f0f12 0%, #1a1a24 50%, #12121a 100%);
		font-family: 'Outfit', system-ui, sans-serif;
		padding: 2rem 1rem;
	}

	.container {
		max-width: 420px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1.5rem;
	}

	.error-box {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 1rem 1.25rem;
		background: rgba(239, 68, 68, 0.12);
		border: 1px solid rgba(239, 68, 68, 0.3);
		border-radius: 12px;
		color: #fca5a5;
		font-size: 0.9rem;
		width: 100%;
	}

	.error-icon {
		width: 20px;
		height: 20px;
		flex-shrink: 0;
	}

	.record-button-wrap {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
	}

	.record-btn {
		width: 100px;
		height: 100px;
		border-radius: 50%;
		border: none;
		background: #ef4444;
		color: white;
		font-family: inherit;
		font-size: 1.15rem;
		font-weight: 500;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		transition: all 0.2s ease;
		box-shadow: 0 4px 24px rgba(239, 68, 68, 0.4);
	}

	.record-btn:hover {
		background: #dc2626;
		transform: scale(1.05);
		box-shadow: 0 6px 32px rgba(239, 68, 68, 0.5);
	}

	.record-btn.recording {
		background: #dc2626;
		animation: record-pulse 1.5s ease-in-out infinite;
	}

	@keyframes record-pulse {
		0%, 100% { box-shadow: 0 4px 24px rgba(239, 68, 68, 0.4); }
		50% { box-shadow: 0 4px 32px rgba(239, 68, 68, 0.7); }
	}

	.record-btn-text {
		letter-spacing: -0.02em;
	}

	.record-btn-icon {
		width: 36px;
		height: 36px;
	}

	.record-time {
		color: #71717a;
		font-size: 1rem;
		font-weight: 500;
	}

	.waveform-area {
		width: 100%;
		max-width: 400px;
		aspect-ratio: 400 / 120;
		background: rgba(18, 18, 26, 1);
		border: 1px solid rgba(255, 255, 255, 0.08);
		border-radius: 16px;
		overflow: hidden;
	}

	.waveform-canvas {
		display: block;
		width: 100%;
		height: 100%;
	}

	.upload-link {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		color: #71717a;
		font-size: 0.9rem;
		cursor: pointer;
		transition: color 0.2s;
	}

	.upload-link:hover {
		color: #a1a1aa;
	}

	.upload-link svg {
		width: 18px;
		height: 18px;
	}

	.file-input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
		width: 0;
		height: 0;
	}

	.playback-controls {
		display: flex;
		gap: 1rem;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.65rem 1.25rem;
		border: none;
		border-radius: 12px;
		font-family: inherit;
		font-size: 0.9rem;
		font-weight: 500;
		cursor: pointer;
		transition: all 0.2s ease;
	}

	.btn-play {
		background: #22c55e;
		color: white;
	}

	.btn-play:hover {
		background: #16a34a;
		transform: translateY(-1px);
	}

	.btn-play svg {
		width: 20px;
		height: 20px;
	}

	.btn-reset {
		background: transparent;
		color: #a1a1aa;
		border: 1px solid rgba(255, 255, 255, 0.15);
	}

	.btn-reset:hover {
		background: rgba(255, 255, 255, 0.06);
		color: #f4f4f5;
	}

	.btn-reset svg {
		width: 18px;
		height: 18px;
	}

	.btn-conversation {
		background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
		color: white;
	}

	.btn-conversation:hover:not(:disabled) {
		background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
		transform: translateY(-1px);
	}

	.btn-conversation:disabled {
		opacity: 0.7;
		cursor: not-allowed;
	}

	.btn-conversation svg {
		width: 20px;
		height: 20px;
	}

	.spinner {
		width: 18px;
		height: 18px;
		border: 2px solid rgba(255, 255, 255, 0.3);
		border-top-color: white;
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}

	@keyframes spin {
		to { transform: rotate(360deg); }
	}

	.conversation-error {
		color: #fca5a5;
		font-size: 0.9rem;
		text-align: center;
	}

	.conversation-result {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.conv-bubble {
		padding: 1rem 1.25rem;
		border-radius: 14px;
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid rgba(255, 255, 255, 0.08);
	}

	.conv-bubble.user {
		border-color: rgba(59, 130, 246, 0.3);
		background: rgba(59, 130, 246, 0.08);
	}

	.conv-bubble.assistant {
		border-color: rgba(34, 197, 94, 0.3);
		background: rgba(34, 197, 94, 0.08);
	}

	.conv-label {
		display: block;
		font-size: 0.75rem;
		font-weight: 600;
		color: #a1a1aa;
		margin-bottom: 0.35rem;
	}

	.conv-bubble p {
		margin: 0;
		font-size: 0.95rem;
		line-height: 1.5;
		color: #f4f4f5;
	}

	.btn-play-tts {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		margin-top: 0.75rem;
		padding: 0.4rem 0.75rem;
		background: rgba(34, 197, 94, 0.2);
		border: 1px solid rgba(34, 197, 94, 0.4);
		border-radius: 8px;
		color: #4ade80;
		font-size: 0.85rem;
		cursor: pointer;
		transition: all 0.2s;
	}

	.btn-play-tts:hover {
		background: rgba(34, 197, 94, 0.3);
	}

	.btn-play-tts svg {
		width: 16px;
		height: 16px;
	}
</style>
