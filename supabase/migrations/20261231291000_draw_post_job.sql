-- Posts drawn on the server.
--
-- A designed post waits in awaiting_preview for its review images. The job
-- runner now draws them itself (draw_post: the same scene the campaign page
-- draws, rendered in Node), uploads them to the private previews bucket under
-- a claim taken like claim_preview's, and hands the post to review_post at
-- once. An open page still draws a post the server could not, and a post
-- nobody draws is still reviewed from its words after 20 minutes.

alter type public.job_type add value if not exists 'draw_post';
