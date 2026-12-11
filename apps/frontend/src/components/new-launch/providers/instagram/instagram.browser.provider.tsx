'use client';

import { FC } from 'react';
import {
  PostComment,
  withProvider,
} from '@gitroom/frontend/components/new-launch/providers/high.order.provider';
import { InstagramPreview } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.preview';

const InstagramBrowserSettings: FC = () => {
  return (
    <div className="text-[12px] text-textColor/70">
      One photo is a feed post, several files are a carousel, and a video is a
      Reel. Stories are not available on this channel.
    </div>
  );
};

export default withProvider({
  postComment: PostComment.POST,
  comments: false,
  minimumCharacters: [],
  SettingsComponent: InstagramBrowserSettings,
  CustomPreviewComponent: InstagramPreview,
  dto: undefined,
  maximumCharacters: 2200,
});
