import { useEffect, useRef, useState } from "react";

export function useCamera() {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const requestIdRef = useRef(0);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");

  const stop = () => {
    requestIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const start = async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setStatus("unavailable");
      setError("Live preview needs HTTPS or localhost and a camera-capable browser.");
      return false;
    }
    if (document.visibilityState === "hidden") return false;
    if (streamRef.current) return true;

    const requestId = ++requestIdRef.current;
    setStatus("requesting");
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
      if (requestId !== requestIdRef.current || document.visibilityState === "hidden") {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStatus("live");
      return true;
    } catch (permissionError) {
      if (requestId !== requestIdRef.current) return false;
      setStatus("denied");
      setError(permissionError?.name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access in browser settings to use live preview."
        : "A camera is unavailable or in use by another app.");
      return false;
    }
  };

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") stop();
      else if (videoRef.current) start();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      stop();
    };
  }, []);

  return { videoRef, status, error, start, stop };
}
