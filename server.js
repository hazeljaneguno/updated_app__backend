
/*
  CHATTERBOX BACKEND
  Firebase Admin + Express + LiveKit

  Supports:
  - Local Firebase JSON credentials
  - Render environment credentials
  - Firebase Authentication
  - Firestore
  - LiveKit voice and video calls
*/

import 'dotenv/config';
import express from 'express';

import { readFileSync } from 'node:fs';

import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { AccessToken } from 'livekit-server-sdk';


/* ========================================
   1. ENVIRONMENT CONFIGURATION
======================================== */

const requiredVariables = [
    'LIVEKIT_URL',
    'LIVEKIT_API_KEY',
    'LIVEKIT_API_SECRET'
];

for (const key of requiredVariables) {
    if (!process.env[key]) {
        console.error(`Missing environment variable: ${key}`);
        process.exit(1);
    }
}


/* ========================================
   2. FIREBASE CONNECTION
======================================== */

try {
    let serviceAccount;

    // RENDER DEPLOYMENT
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {

        serviceAccount = JSON.parse(
            process.env.FIREBASE_SERVICE_ACCOUNT_JSON
        );

        console.log('Using Firebase environment credentials');

    } else {

        // LOCAL DEVELOPMENT
        const firebaseFile = new URL(
            './config/firebase-account-service.json',
            import.meta.url
        );

        serviceAccount = JSON.parse(
            readFileSync(firebaseFile, 'utf8')
        );

        console.log('Using local Firebase JSON credentials');
    }

    initializeApp({
        credential: cert(serviceAccount)
    });

    console.log('Firebase Admin initialized');

} catch (error) {

    console.error(
        'Firebase initialization failed:',
        error.message
    );

    process.exit(1);
}

const db = getFirestore();
const auth = getAuth();


/* ========================================
   3. EXPRESS CONFIGURATION
======================================== */

const app = express();

app.use(express.json({
    limit: '32kb'
}));


/* ========================================
   4. HEALTH CHECK
======================================== */

app.get('/health', (req, res) => {

    res.json({
        ok: true,
        service: 'Chatterbox Backend',
        status: 'Running'
    });

});


/* ========================================
   5. FIREBASE AUTHENTICATION
======================================== */

async function authenticate(req, res, next) {

    try {

        const authorization =
            req.headers.authorization || '';

        if (!authorization.startsWith('Bearer ')) {

            return res.status(401).json({
                error: 'Authentication required'
            });

        }

        const token = authorization.slice(7);

        req.user = await auth.verifyIdToken(token);

        next();

    } catch {

        return res.status(401).json({
            error: 'Invalid or expired authentication token'
        });

    }
}


/* ========================================
   6. LIVEKIT TOKEN GENERATION
======================================== */

app.post('/livekit/token', authenticate, async (req, res) => {

    try {

        const id = req.body?.conversationId;

        // VALIDATE CONVERSATION ID

        if (
            typeof id !== 'string' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(id)
        ) {

            return res.status(400).json({
                error: 'Invalid conversation ID'
            });

        }


        // GET CONVERSATION FROM FIRESTORE

        const doc = await db
            .collection('conversations')
            .doc(id)
            .get();

        const members = doc.data()?.members;


        // VERIFY CONVERSATION MEMBERSHIP

        if (
            !doc.exists ||
            !Array.isArray(members) ||
            !members.includes(req.user.uid)
        ) {

            return res.status(403).json({
                error: 'Conversation access denied'
            });

        }


        // CREATE LIVEKIT ACCESS TOKEN

        const token = new AccessToken(
            process.env.LIVEKIT_API_KEY,
            process.env.LIVEKIT_API_SECRET,
            {
                identity: req.user.uid,
                ttl: '10m'
            }
        );


        // ROOM PERMISSIONS

        token.addGrant({
            roomJoin: true,
            room: `chat-${id}`,
            canPublish: true,
            canSubscribe: true
        });


        // RETURN CONNECTION DETAILS

        res.json({
            url: process.env.LIVEKIT_URL,
            token: await token.toJwt()
        });

    } catch (error) {

        console.error(
            'LiveKit token error:',
            error.message
        );

        res.status(500).json({
            error: 'Unable to generate LiveKit token'
        });

    }

});


/* ========================================
   7. START BACKEND SERVER
======================================== */

const PORT = process.env.PORT || 3000;

app.listen(PORT, '0.0.0.0', () => {

    console.log('================================');
    console.log(' CHATTERBOX BACKEND');
    console.log('================================');
    console.log(`Server running on port ${PORT}`);
    console.log('Firebase Admin: Initialized');
    console.log('LiveKit: Configured');
    console.log('================================');

});
