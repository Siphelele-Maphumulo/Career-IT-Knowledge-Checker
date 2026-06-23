class ProctoringSystem { 
    constructor(examId, studentId) {
        this.examActive = true; 
        this.terminated = false;
        this.violations = []; 
        this.warningCount = 0; 
        this.MAX_WARNINGS = 5;
        this.examId = examId || window.examId || '0';
        this.studentId = studentId || window.studentId || '0';

        // Anti-false-positive controls
        this.violationCooldownMs = 15000;
        this.lastViolationAt = {};
        this.examStartAt = Date.now();
        this.gracePeriodMs = 8000;

        // Natural behavior tolerance
        this.audioSampleMs = 500;
        this.noiseSpikeMinDurationMs = 2500;
        this.voiceVarianceMinDurationMs = 5000;
        this.headMovementMinDurationMs = 2500;
        this.noiseSpikeStartAt = null;
        this.voiceVarianceStartAt = null;
        this.headMovementStartAt = null;
        this.fastMouseStartAt = null;
        this.lastFastMouseFlagAt = 0;

        // ACCURACY-ENHANCED THRESHOLDS
        this.NOISE_THRESHOLD = 37.6;
        this.MULTIPLE_VOICES_THRESHOLD = 400;
        this.EYE_OFF_SCREEN_THRESHOLD = 2500;
        this.HEAD_MOVEMENT_THRESHOLD = 0.14;
        this.FACE_LOST_THRESHOLD = 400;
        this.MOUTH_MOVEMENT_THRESHOLD = 1.6;
        this.LOOKING_DOWN_ANGLE = -12;

        // Countdown state
        this.countdownActive = false;
        this.countdownValue = 3;
        this.countdownOverlay = null;

        // Behavioral thresholds
        this.FAST_MOUSE_SPEED_PX_PER_S = 6000;
        this.FAST_MOUSE_SUSTAIN_MS = 700;
        this.FAST_MOUSE_COOLDOWN_MS = 15000;

        // State tracking 
        this.lastEyeContact = Date.now(); 
        this.lastFaceDetected = Date.now(); 
        this.backgroundNoiseBaseline = 40; 
        this.calibrationComplete = false; 
        this.previousNosePosition = null; 
        this.previousMouthHeight = null; 

        // Media streams 
        this.audioStream = null; 
        this.videoStream = null; 
        this.videoElement = null;

        // Face detection 
        this.faceapi = null; 
        this.detectionInterval = null; 
        this.audioMonitor = null;
        
        this.cameraActive = false;
    } 

    async initialize(sharedStream) { 
        console.log('🔒 Initializing Professional Proctoring System...'); 
        this.showStatusBanner(); 
        await this.loadFaceApi(); 

        try {
            console.log('📷 Requesting camera access...');
            let streamToUse = sharedStream;
            if (!streamToUse || !streamToUse.active || streamToUse.getVideoTracks().length === 0) {
                streamToUse = await navigator.mediaDevices.getUserMedia({
                    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
                    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true }
                });
                console.log('✅ Fresh camera stream acquired');
            }
            
            this.audioStream = streamToUse;
            this.videoStream = streamToUse;
            this.cameraActive = true;
            this.showCameraPreview();
            
        } catch (err) {
            console.error('❌ Camera access failed:', err);
            this.logViolation('CRITICAL', 'Camera unavailable - cannot proceed with proctoring');
            this.updateCameraStatus('❌ Camera access denied - please allow camera permissions');
            return;
        }

        await this.initAudioMonitoring(); 
        await this.initVideoMonitoring(); 
        this.initEnvironmentLockdown(); 
        this.initBehavioralMonitoring(); 
        this.startMonitoringLoop(); 

        console.log('✅ Proctoring System Active - Camera ON'); 
        this.logToServer('INFO', 'Proctoring started successfully');
        this.updateCameraStatus('✅ Camera active - Face monitoring engaged');
    }
    
    showCameraPreview() {
        let previewContainer = document.getElementById('camera-preview-container');
        if (!previewContainer) {
            previewContainer = document.createElement('div');
            previewContainer.id = 'camera-preview-container';
            previewContainer.style.cssText = 'position: fixed; bottom: 80px; right: 20px; width: 160px; height: 120px; background: #000; border-radius: 12px; overflow: hidden; z-index: 9998; border: 2px solid #10b981; box-shadow: 0 4px 12px rgba(0,0,0,0.3); cursor: pointer;';
            previewContainer.title = "Your camera feed - click to expand";
            document.body.appendChild(previewContainer);
            
            previewContainer.addEventListener('click', () => {
                if (previewContainer.style.width === '320px') {
                    previewContainer.style.width = '160px';
                    previewContainer.style.height = '120px';
                } else {
                    previewContainer.style.width = '320px';
                    previewContainer.style.height = '240px';
                }
            });
        }
        
        let previewVideo = document.getElementById('camera-preview-video');
        if (!previewVideo) {
            previewVideo = document.createElement('video');
            previewVideo.id = 'camera-preview-video';
            previewVideo.style.cssText = 'width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1);';
            previewVideo.autoplay = true;
            previewVideo.muted = true;
            previewVideo.playsInline = true;
            previewContainer.innerHTML = '';
            previewContainer.appendChild(previewVideo);
        }
        
        if (this.videoStream) {
            previewVideo.srcObject = this.videoStream;
            previewVideo.play().catch(e => console.warn);
        }
    }
    
    updateCameraStatus(message) {
        let statusDiv = document.getElementById('camera-status-text');
        if (!statusDiv) {
            const banner = document.getElementById('proctoring-banner');
            if (banner) {
                statusDiv = document.createElement('span');
                statusDiv.id = 'camera-status-text';
                statusDiv.style.cssText = 'font-size: 10px; background: #1e3a5f; padding: 2px 8px; border-radius: 12px; margin-left: 8px;';
                banner.appendChild(statusDiv);
            }
        }
        if (statusDiv) statusDiv.textContent = message;
    }

    showStatusBanner() { 
        if (document.getElementById('proctoring-banner')) return;
        
        const banner = document.createElement('div'); 
        banner.id = 'proctoring-banner'; 
        banner.style.cssText = 'position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%); background: #09294d; color: white; padding: 8px 15px; border-radius: 20px; font-size: 12px; z-index: 9999; display: flex; align-items: center; gap: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.2);'; 
        banner.innerHTML = '<span class="live-indicator" style="width: 10px; height: 10px; background: #10b981; border-radius: 50%; animation: pulse 2s infinite;"></span>' + 
            '<span>🎥 Proctoring Active</span>' + 
            '<span id="violation-counter" style="background: #ef4444; padding: 2px 6px; border-radius: 10px; font-size: 10px;">0</span>' +
            '<span id="camera-badge" style="background: #22c55e; padding: 2px 6px; border-radius: 10px; font-size: 10px;">📷 ON</span>'; 
        document.body.appendChild(banner); 

        const style = document.createElement('style'); 
        style.textContent = ` 
            @keyframes pulse { 
                0% { opacity: 1; transform: scale(1); } 
                50% { opacity: 0.5; transform: scale(1.2); } 
                100% { opacity: 1; transform: scale(1); } 
            } 
            @keyframes warningFlash {
                0% { background: #ef4444; }
                100% { background: #09294d; }
            }
        `; 
        document.head.appendChild(style); 
    } 

    async loadFaceApi() { 
        return new Promise((resolve) => { 
            if (window.faceapi) { 
                this.faceapi = window.faceapi; 
                resolve(); 
                return; 
            } 

            const script = document.createElement('script'); 
            script.src = 'https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js'; 
            script.onload = async () => { 
                try { 
                    const MODEL_URL = 'models';
                    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL); 
                    await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL); 
                    await faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL); 
                    this.faceapi = faceapi; 
                    console.log('✅ Face detection models loaded'); 
                    resolve(); 
                } catch (err) { 
                    console.warn('Face-api model load issue:', err); 
                    resolve(); 
                } 
            }; 
            script.onerror = () => { 
                console.warn('Face-api script failed'); 
                resolve(); 
            }; 
            document.head.appendChild(script); 
        }); 
    } 

    async initVideoMonitoring() { 
        try { 
            if (!this.videoStream || this.videoStream.getVideoTracks().length === 0) {
                throw new Error('No video stream available');
            }

            let videoElement = document.getElementById('proctorVideo'); 
            if (!videoElement) { 
                videoElement = document.createElement('video'); 
                videoElement.id = 'proctorVideo'; 
                videoElement.style.cssText = 'position: fixed; top: -9999px; left: -9999px; width: 1px; height: 1px; opacity: 0;';
                document.body.appendChild(videoElement); 
            } 

            videoElement.srcObject = this.videoStream; 
            videoElement.muted = true; 
            videoElement.setAttribute('playsinline', '');
            
            await new Promise((resolve) => {
                videoElement.onloadedmetadata = () => {
                    videoElement.play().then(resolve).catch(resolve);
                };
                setTimeout(resolve, 2000);
            });
            
            this.videoElement = videoElement;
            this.videoCanvas = document.createElement('canvas'); 
            this.videoContext = this.videoCanvas.getContext('2d'); 

            this.startFaceDetection(videoElement); 
            this.updateCameraStatus('✅ Camera ready - tracking face');

        } catch (err) { 
            console.error('Video monitoring error:', err);
            this.logViolation('CRITICAL', 'Camera monitoring unavailable - ' + err.message); 
            this.updateCameraStatus('❌ Camera error - please refresh');
        } 
    } 

    async startFaceDetection(videoElement) { 
        this.detectionInterval = setInterval(async () => { 
            if (!this.examActive || !videoElement || !videoElement.videoWidth) return; 

            try { 
                if (this.faceapi && videoElement.videoWidth > 0) { 
                    const detections = await this.faceapi 
                        .detectAllFaces(videoElement, new this.faceapi.TinyFaceDetectorOptions()) 
                        .withFaceLandmarks() 
                        .withFaceExpressions(); 
                    this.processFaceDetections(detections); 
                    
                    if (detections.length > 0 && !this.cameraStatusUpdated) {
                        this.updateCameraStatus('✅ Face detected - monitoring active');
                        this.cameraStatusUpdated = true;
                    }
                } 
            } catch (err) { }
        }, 300);
    } 

    processFaceDetections(detections) { 
        if (!detections || detections.length === 0) { 
            const timeLost = Date.now() - this.lastFaceDetected;
            if (timeLost > this.FACE_LOST_THRESHOLD) { 
                this.updateCameraStatus(`⚠️ No face detected for ${Math.floor(timeLost/1000)}s`);
                this.handleCountdown(timeLost, 'FACE NOT DETECTED');
            } 
            return; 
        } 

        this.lastFaceDetected = Date.now(); 
        this.hideCountdown();
        this.updateCameraStatus('✅ Face locked - monitoring');

        if (detections.length > 1) { 
            this.logViolation('VISUAL', 'Multiple people detected in camera frame'); 
        } 

        const face = detections[0]; 

        const lookingAtScreen = this.detectGazeDirection(face.landmarks); 
        if (!lookingAtScreen) { 
            if (Date.now() - this.lastEyeContact > this.EYE_OFF_SCREEN_THRESHOLD) { 
                this.logViolation('VISUAL', 'Looking away from screen'); 
                this.updateCameraStatus('⚠️ Looking away from screen');
            } 
        } else { 
            this.lastEyeContact = Date.now(); 
        } 

        const headMovement = this.detectHeadMovement(face.landmarks); 
        if (headMovement > this.HEAD_MOVEMENT_THRESHOLD) {
            const now = Date.now();
            if (!this.headMovementStartAt) this.headMovementStartAt = now;
            if (now - this.headMovementStartAt >= this.headMovementMinDurationMs) {
                this.logViolation('VISUAL', 'Excessive head movement detected');
                this.headMovementStartAt = now;
            }
        } else {
            this.headMovementStartAt = null;
        }

        if (this.detectFaceObstruction(face.landmarks)) { 
            this.logViolation('VISUAL', 'Face partially obscured'); 
        } 

        const headPose = this.estimateHeadPose(face.landmarks); 
        if (headPose.pitch < this.LOOKING_DOWN_ANGLE) { 
            this.logViolation('VISUAL', 'Looking down - possible phone use'); 
        } 

        if (this.detectLipMovement(face.landmarks, face.expressions)) { 
            this.logViolation('BEHAVIOR', 'Lip movement detected - possible verbal communication'); 
        } 
    } 

    detectGazeDirection(landmarks) {
        const leftEye = landmarks.getLeftEye();
        const rightEye = landmarks.getRightEye();
        const nose = landmarks.getNose();

        if (!leftEye.length || !rightEye.length || !nose.length) return true;

        const eyeCenterX = (leftEye[0].x + rightEye[3].x) / 2;
        const noseX = nose[0].x;
        const offset = Math.abs(eyeCenterX - noseX) / 100;

        return offset < 0.35;
    }

    detectHeadMovement(landmarks) {
        const nose = landmarks.getNose();
        if (!nose || nose.length === 0) return 0;

        if (!this.previousNosePosition) {
            this.previousNosePosition = { x: nose[0].x, y: nose[0].y };
            return 0;
        }

        const movement = Math.hypot(
            nose[0].x - this.previousNosePosition.x,
            nose[0].y - this.previousNosePosition.y
        ) / 30;

        this.previousNosePosition = { x: nose[0].x, y: nose[0].y };
        return movement;
    }

    detectFaceObstruction(landmarks) {
        return landmarks.positions.length < 68;
    }

    estimateHeadPose(landmarks) {
        const nose = landmarks.getNose();
        const jaw = landmarks.getJawOutline();
        if (!nose.length || !jaw.length) return { pitch: 0 };

        const noseTip = nose[3];
        const chin = jaw[8];
        const pitch = Math.atan2(noseTip.y - chin.y, noseTip.x - chin.x) * (180 / Math.PI) + 90;

        return { pitch: pitch };
    }

    detectLipMovement(landmarks, expressions) {
        const mouth = landmarks.getMouth();
        if (!mouth.length) return false;

        const mouthHeight = Math.abs(mouth[14].y - mouth[18].y);
        let moved = false;

        if (this.previousMouthHeight !== null) {
            if (Math.abs(mouthHeight - this.previousMouthHeight) > this.MOUTH_MOVEMENT_THRESHOLD) {
                moved = true;
            }
        }

        this.previousMouthHeight = mouthHeight;
        return moved || expressions.surprised > 0.8;
    }

    async initAudioMonitoring() {
        try {
            const audioContext = new (window.AudioContext || window.webkitAudioContext)();
            const source = audioContext.createMediaStreamSource(this.audioStream);
            const analyser = audioContext.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            
            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            setTimeout(() => this.calibrateNoise(analyser), 2000);
            
            this.audioMonitor = setInterval(() => {
                if (!this.examActive) return;
                analyser.getByteFrequencyData(dataArray);
                this.analyzeAudio(dataArray);
            }, this.audioSampleMs);
        } catch (e) {
            console.warn('Audio monitoring failed:', e);
        }
    }

    calibrateNoise(analyser) {
        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        let sum = 0;
        for (let i = 0; i < 10; i++) {
            analyser.getByteFrequencyData(dataArray);
            sum += dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
        }
        this.backgroundNoiseBaseline = sum / 10;
        this.calibrationComplete = true;
        console.log('✅ Audio calibration complete. Baseline:', this.backgroundNoiseBaseline);
    }

    analyzeAudio(dataArray) {
        if (!this.calibrationComplete) return;
        const average = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;

        if (average > this.backgroundNoiseBaseline + this.NOISE_THRESHOLD) {
            if (!this.noiseSpikeStartAt) this.noiseSpikeStartAt = Date.now();
            if (Date.now() - this.noiseSpikeStartAt > this.noiseSpikeMinDurationMs) {
                this.logViolation('AUDIO', 'Sustained background noise detected');
                this.noiseSpikeStartAt = Date.now();
            }
        } else {
            this.noiseSpikeStartAt = null;
        }

        const variance = this.calculateVariance(dataArray);
        if (variance > this.MULTIPLE_VOICES_THRESHOLD) {
            if (!this.voiceVarianceStartAt) this.voiceVarianceStartAt = Date.now();
            if (Date.now() - this.voiceVarianceStartAt > this.voiceVarianceMinDurationMs) {
                this.logViolation('AUDIO', 'Multiple voices or abnormal sound patterns detected');
                this.voiceVarianceStartAt = Date.now();
            }
        } else {
            this.voiceVarianceStartAt = null;
        }
    }

    calculateVariance(dataArray) {
        const mean = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
        return dataArray.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / dataArray.length;
    }

    initEnvironmentLockdown() {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && this.examActive) {
                this.logViolation('SECURITY', 'Tab switched or window minimized');
                this.autoSubmitForCheating('Security Violation: Tab switching is forbidden');
            }
        });

        window.addEventListener('blur', () => {
            if (this.examActive) {
                this.logViolation('SECURITY', 'Window focus lost');
            }
        });

        this.enforceFullscreen();

        document.addEventListener('copy', (e) => e.preventDefault());
        document.addEventListener('paste', (e) => e.preventDefault());
        document.addEventListener('contextmenu', (e) => e.preventDefault());

        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.altKey || e.metaKey || e.key.startsWith('F')) {
                if (e.key !== 'F11') {
                    e.preventDefault();
                    this.logViolation('SECURITY', `Forbidden key combination: ${e.key}`);
                }
            }
        });
    }

    enforceFullscreen() {
        const checkFullscreen = () => {
            if (!document.fullscreenElement && this.examActive) {
                this.logViolation('SECURITY', 'Exited fullscreen mode');
                document.documentElement.requestFullscreen().catch(() => {});
            }
        };
        document.addEventListener('fullscreenchange', checkFullscreen);
        setInterval(checkFullscreen, 5000);
    }

    initBehavioralMonitoring() {
        let lastX = 0, lastY = 0, lastTime = Date.now();
        document.addEventListener('mousemove', (e) => {
            const now = Date.now();
            const dt = (now - lastTime) / 1000;
            if (dt > 0) {
                const dist = Math.hypot(e.clientX - lastX, e.clientY - lastY);
                const speed = dist / dt;
                if (speed > this.FAST_MOUSE_SPEED_PX_PER_S) {
                    if (!this.fastMouseStartAt) this.fastMouseStartAt = now;
                    if (now - this.fastMouseStartAt > this.FAST_MOUSE_SUSTAIN_MS) {
                        if (now - this.lastFastMouseFlagAt > this.FAST_MOUSE_COOLDOWN_MS) {
                            this.logViolation('BEHAVIOR', 'Erratic mouse movement');
                            this.lastFastMouseFlagAt = now;
                        }
                    }
                } else {
                    this.fastMouseStartAt = null;
                }
            }
            lastX = e.clientX; lastY = e.clientY; lastTime = now;
        });
    }

    startMonitoringLoop() {
        setInterval(() => {
            if (!this.examActive) return;
            const devtools = window.outerWidth - window.innerWidth > 160 || window.outerHeight - window.innerHeight > 160;
            if (devtools) {
                this.logViolation('SECURITY', 'Developer tools detected');
                this.autoSubmitForCheating('Security Violation: Developer tools detected');
            }
        }, 2000);
    }

    shouldCountViolation(type) {
        const now = Date.now();
        if (now - this.examStartAt < this.gracePeriodMs) return false;
        if (this.lastViolationAt[type] && now - this.lastViolationAt[type] < this.violationCooldownMs) return false;
        this.lastViolationAt[type] = now;
        return true;
    }

    logViolation(type, description) {
        if (!this.examActive || !this.shouldCountViolation(type)) return;

        this.warningCount++;
        const violation = {
            type,
            description,
            timestamp: new Date().toISOString(),
            examId: this.examId,
            studentId: this.studentId,
            warningNumber: this.warningCount
        };

        this.violations.push(violation);
        console.warn(`🚨 PROCTORING VIOLATION [${type}]: ${description}`);

        const counter = document.getElementById('violation-counter');
        if (counter) counter.textContent = this.warningCount;

        this.showWarning(description);
        this.captureEvidence(violation);
        this.sendViolationToServer(violation);

        if (this.warningCount >= this.MAX_WARNINGS) {
            this.autoSubmitForCheating('Maximum warnings exceeded');
        }
    }

    async captureEvidence(violation) {
        if (!this.videoElement) return;
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        canvas.getContext('2d').drawImage(this.videoElement, 0, 0, 640, 480);
        violation.screenshot = canvas.toDataURL('image/jpeg', 0.6);
    }

    showWarning(message) {
        const banner = document.getElementById('proctoring-banner');
        if (banner) {
            banner.style.animation = 'warningFlash 0.5s 3';
            setTimeout(() => banner.style.animation = '', 1500);
        }

        const toast = document.createElement('div');
        toast.style.cssText = 'position: fixed; top: 20px; left: 50%; transform: translateX(-50%); background: #ef4444; color: white; padding: 12px 25px; border-radius: 8px; z-index: 100000; box-shadow: 0 4px 15px rgba(0,0,0,0.3); font-weight: bold; font-size: 14px;';
        toast.innerHTML = `⚠️ WARNING (${this.warningCount}/${this.MAX_WARNINGS}): ${message}`;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 4000);
    }

    autoSubmitForCheating(reason) {
        if (this.terminated) return;
        this.terminated = true;
        this.examActive = false;

        this.logToServer('CRITICAL', `EXAM TERMINATED: ${reason}`);
        alert(`EXAM TERMINATED: ${reason}\n\nYour responses are being submitted.`);

        const form = document.getElementById('myform');
        if (form) {
            const input = document.createElement('input');
            input.type = 'hidden';
            input.name = 'cheating_terminated';
            input.value = 'true';
            form.appendChild(input);
            form.submit();
        }
    }

    handleCountdown(timeLost, reason) {
        const remaining = Math.ceil((15000 - timeLost) / 1000);
        if (remaining <= 0) {
            this.autoSubmitForCheating(`Face not detected for 15 seconds`);
        } else if (remaining <= 10) {
            this.showCountdown(remaining, reason);
        }
    }

    showCountdown(seconds, reason) {
        if (!this.countdownOverlay) {
            this.countdownOverlay = document.createElement('div');
            this.countdownOverlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(220, 38, 38, 0.9); color: white; z-index: 100001; display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: sans-serif;';
            document.body.appendChild(this.countdownOverlay);
        }
        this.countdownOverlay.style.display = 'flex';
        this.countdownOverlay.innerHTML = `<h1 style="font-size: 48px; margin-bottom: 20px;">⚠️ ${reason}</h1><div style="font-size: 120px; font-weight: bold;">${seconds}</div><p style="font-size: 20px; margin-top: 20px;">Please return to the camera view immediately!</p>`;
    }

    hideCountdown() {
        if (this.countdownOverlay) this.countdownOverlay.style.display = 'none';
    }

    sendViolationToServer(violation) {
        const formData = new FormData();
        formData.append('page', 'proctoring');
        formData.append('operation', 'log_violation');
        formData.append('violation_data', JSON.stringify(violation));
        fetch('controller.jsp', { method: 'POST', body: formData }).catch(console.error);
    }

    logToServer(type, message) {
        const formData = new FormData();
        formData.append('page', 'proctoring');
        formData.append('operation', 'log_violation');
        formData.append('violation_data', JSON.stringify({
            type, description: message, timestamp: new Date().toISOString(),
            examId: this.examId, studentId: this.studentId
        }));
        fetch('controller.jsp', { method: 'POST', body: formData }).catch(console.error);
    }

    stop() {
        this.examActive = false;
        if (this.detectionInterval) clearInterval(this.detectionInterval);
        if (this.audioMonitor) clearInterval(this.audioMonitor);
        if (this.videoStream) this.videoStream.getTracks().forEach(t => t.stop());
    }
}

