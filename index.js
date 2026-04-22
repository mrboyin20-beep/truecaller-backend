// index.js - Truecaller Callback Backend
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const admin = require('firebase-admin');

// Firebase Admin SDK initialize
const serviceAccount = require('./service-account.json');
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: "https://cash-vibe-default-rtdb.firebaseio.com" // Aapka database URL
});

const app = express();
app.use(cors());
app.use(express.json());

// ============================================
// 📞 TRUECALLER CALLBACK ENDPOINT
// Truecaller yahan data bhejega user verify hone ke baad
// ============================================
app.post('/api/truecaller-callback', async (req, res) => {
    console.log('📞 Callback received at:', new Date().toISOString());
    console.log('Request body:', JSON.stringify(req.body, null, 2));

    try {
        const { requestId, accessToken, endpoint } = req.body;

        if (!accessToken) {
            console.error('❌ No access token received');
            return res.status(400).json({ success: false, error: 'No access token' });
        }

        // 1. Truecaller se user profile fetch karo
        console.log('🔍 Fetching profile from Truecaller...');
        const profileResponse = await axios.get(endpoint, {
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Cache-Control': 'no-cache'
            },
            timeout: 5000
        });

        const profile = profileResponse.data;
        console.log('✅ Profile fetched:', JSON.stringify(profile, null, 2));

        // 2. Verified mobile number extract karo
        let verifiedNumber = null;
        if (profile.phoneNumbers && profile.phoneNumbers.length > 0) {
            verifiedNumber = profile.phoneNumbers[0];
        } else if (profile.phoneNumber) {
            verifiedNumber = profile.phoneNumber;
        } else {
            throw new Error('No phone number found in Truecaller response');
        }

        // 3. Number clean karo - SAFE VERSION (YAHI FIX HAI)
        let cleanNumber = verifiedNumber;
        if (typeof verifiedNumber === 'string') {
            cleanNumber = verifiedNumber.replace(/[^0-9]/g, '');
            if (cleanNumber.startsWith('91') && cleanNumber.length === 12) {
                cleanNumber = cleanNumber.substring(2);
            }
        } else if (typeof verifiedNumber === 'number') {
            cleanNumber = verifiedNumber.toString();
        } else {
            console.error('❌ verifiedNumber is neither string nor number:', verifiedNumber);
            throw new Error('Invalid phone number format');
        }
        
        console.log(`📱 Verified phone number: ${cleanNumber}`);

        // 4. Firebase mein store karo
        const db = admin.database();
        await db.ref(`pending_truecaller_verifications/${requestId}`).set({
            phoneNumber: cleanNumber,
            verifiedAt: Date.now(),
            status: 'pending_link'
        });

        console.log(`✅ Stored pending verification for requestId: ${requestId}`);

        // 5. Truecaller ko success response
        res.status(200).json({
            success: true,
            message: 'Verification successful',
            phoneNumber: cleanNumber,
            requestId: requestId
        });

    } catch (error) {
        console.error('❌ Error in callback:', error.message);
        if (error.response) {
            console.error('Response data:', error.response.data);
        }
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});
// ============================================
// 🔍 CHECK VERIFICATION STATUS (Polling ke liye)
// Frontend isse baar baar call karega
// ============================================
app.get('/api/verification-status/:requestId', async (req, res) => {
    try {
        const { requestId } = req.params;
        const db = admin.database();
        
        const snapshot = await db.ref(`pending_truecaller_verifications/${requestId}`).once('value');
        const data = snapshot.val();
        
        if (data && data.status === 'linked') {
            res.json({ 
                verified: true, 
                phoneNumber: data.phoneNumber 
            });
        } else if (data && data.status === 'pending_link') {
            res.json({ 
                verified: false, 
                pending: true 
            });
        } else {
            res.json({ verified: false });
        }
    } catch (error) {
        console.error('Status check error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// 🔗 LINK VERIFIED PHONE TO USER
// Email verify hone ke baad frontend yeh call karega
// ============================================
app.post('/api/link-phone-to-user', async (req, res) => {
    try {
        const { requestId, userEmail, phoneNumber } = req.body;
        
        if (!requestId || !userEmail) {
            return res.status(400).json({ error: 'requestId and userEmail required' });
        }
        
        const db = admin.database();
        
        // Check if verification exists
        const snapshot = await db.ref(`pending_truecaller_verifications/${requestId}`).once('value');
        const pendingData = snapshot.val();
        
        if (!pendingData) {
            return res.status(404).json({ error: 'No pending verification found for this requestId' });
        }
        
        // Get user from Firebase Auth
        const user = await admin.auth().getUserByEmail(userEmail);
        
        // Update user's phone number
        const fullNumber = `+91${pendingData.phoneNumber}`;
        await admin.auth().updateUser(user.uid, {
            phoneNumber: fullNumber
        });
        
        // Update Realtime Database
        await db.ref(`users/${user.uid}`).update({
            mobile: pendingData.phoneNumber,
            phoneVerified: true,
            phoneVerifiedAt: Date.now(),
            phoneProvider: 'truecaller'
        });
        
        // Mark as linked
        await db.ref(`pending_truecaller_verifications/${requestId}`).update({
            status: 'linked',
            linkedToUid: user.uid,
            linkedAt: Date.now()
        });
        
        res.json({ 
            success: true, 
            message: 'Phone number linked successfully',
            phoneNumber: pendingData.phoneNumber
        });
        
    } catch (error) {
        console.error('Link error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// 🏥 HEALTH CHECK
// ============================================
app.get('/api/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        timestamp: Date.now(),
        message: 'Truecaller callback server is running'
    });
});

// ============================================
// 🚀 START SERVER
// ============================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`✅ Server running on port ${PORT}`);
    console.log(`📞 Callback URL: http://localhost:${PORT}/api/truecaller-callback`);
});