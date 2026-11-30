import { useEffect, useRef, useState } from 'react';
import DrumPlayer from '../../../utils/rhythm/DrumPlayer';
import { activeSteps } from '../../../utils/rhythm/drumModel';

const IDLE = { steps: [], countIn: false, silent: false, bar: 0 };

export default function useDrumPlayback({ pattern, built, bpm, options, isPlaying, setIsPlaying }) {
  const latest = useRef();
  latest.current = { pattern, built, bpm, options };
  const [view, setView] = useState(IDLE);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!isPlaying) return;
    let cancelled = false;
    let frame;
    let signature = '';
    setError(false);
    const draw = () => {
      const position = DrumPlayer.position();
      const bar = DrumPlayer.bar(position);
      const steps = activeSteps(latest.current.pattern, latest.current.built, position);
      const next = `${steps.join()}|${bar.countIn}|${bar.silent}|${bar.number}`;
      if (next !== signature) {
        signature = next;
        setView({ steps, countIn: bar.countIn, silent: bar.silent, bar: bar.number });
      }
      frame = requestAnimationFrame(draw);
    };
    DrumPlayer.init().then(() => {
      if (cancelled) return;
      const config = latest.current;
      DrumPlayer.start(config.built, config.bpm, config.options);
      draw();
    }).catch(problem => {
      if (cancelled) return;
      console.error('Drum playback failed:', problem);
      setError(true);
      setIsPlaying(false);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      DrumPlayer.stop();
      setView(IDLE);
    };
  }, [isPlaying, setIsPlaying]);

  useEffect(() => {
    if (isPlaying) DrumPlayer.update(built, bpm, options);
  }, [built, bpm, options, isPlaying]);

  useEffect(() => () => DrumPlayer.dispose(), []);

  return { ...(isPlaying ? view : IDLE), error };
}
