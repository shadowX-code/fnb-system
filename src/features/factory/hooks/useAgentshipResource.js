import { useEffect, useRef, useState } from "react";

export default function useResource(load, key) {
  const owner = useRef(load);
  owner.current = load;
  const [state, setState] = useState(null);
  useEffect(() => {
    let active = true;
    const request = owner.current;
    if (key !== null) Promise.resolve().then(request).then(
      (data) => { if (active) setState({ key, data }); },
      (error) => { if (active) setState({ key, error: error.message }); },
    );
    return () => { active = false; };
  }, [key]);
  return state?.key === key ? state : { loading: key !== null };
}
