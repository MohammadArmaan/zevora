import { useEffect, useState } from 'react';

/** Phones and tablets (touch, with more than one camera) get a flip button. */
export function useCanFlipCamera(cameraOn: boolean) {
  const [can, setCan] = useState(false);
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    void navigator.mediaDevices.enumerateDevices().then((devices) => {
      const cameras = devices.filter((d) => d.kind === 'videoinput').length;
      setCan(touch && cameras > 1);
    });
  }, [cameraOn]);
  return can;
}
