This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Security (Sprint 3 fixes)

- Users can no longer self-edit `isPremium`, `premiumExpiry`, or `activeSubscriptionId` via the Firestore SDK.
- Premium content is gated at the rules layer via the `isPremiumUser()` helper. This adds a user-document access when a premium read is evaluated; Firestore rules are not query filters, so splitting protected payloads into a dedicated subcollection remains the preferred long-term design.
- The Google Play webhook uses Pub/Sub OIDC push authentication in production. Set `GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL` to the configured push-auth service account and `GOOGLE_PUBSUB_AUDIENCE` to the exact audience configured on the Pub/Sub push subscription (normally the webhook URL). Legacy `?token=` query-string auth is allowed only outside production.
- `POST /api/profile/delete` performs full data deletion for nested user data and top-level `bookmarks`, `history`, and `search_queries` records before deleting the user document and Firebase Auth account.
