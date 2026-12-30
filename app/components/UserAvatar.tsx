// The picture of a user, or the first letter of the name. Drawn here: nothing is asked of another site.
import React, { useState } from 'react';

interface Props {
  name: string;
  url?: string | null;
  /** The size, and the size of the letter. */
  className: string;
}

export const UserAvatar: React.FC<Props> = ({ name, url, className }) => {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className={`rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center bg-gradient-to-br from-pink-500 to-purple-600 text-white font-bold ${className}`}>
      {url && url !== failed
        ? <img src={url} alt={name} className="w-full h-full object-cover" onError={() => setFailed(url)} />
        : name.charAt(0).toUpperCase()}
    </div>
  );
};
