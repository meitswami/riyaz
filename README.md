# रियाज़

YouTube पर गाना खोजो, सुनो, और बोल के साथ एक-एक हिस्से का रियाज़ करो.

## चलाना
Node 22.13+ चाहिए. कोई npm install नहीं.

    cp .env.example .env      # YOUTUBE_API_KEY भरो
    npm start                 # http://localhost:3000

Key के बिना भी चलता है: सर्च में YouTube link पेस्ट करो. index.html को सीधे डबल-क्लिक करके मत खोलो, YouTube player को असली address चाहिए (error 153).

## बिना सर्वर के
`docs/` फ़ोल्डर अकेला भी चलता है, किसी भी मुफ़्त static hosting (GitHub Pages, Netlify) पर. तब key ऐप के अंदर डलती है और गानों की सूची उसी browser में रहती है. Google Console में key को अपनी site के address (HTTP referrer) और YouTube Data API v3 तक सीमित करो.

## VPS पर
    pm2 start server.js --name riyaz --node-args="--env-file-if-exists=.env"

Nginx से HTTPS domain को port 3000 पर proxy करो, `X-Forwarded-Proto` और `X-Forwarded-For` के साथ. फ़ोन पर माइक सिर्फ़ HTTPS पर चलता है.

## क्या सेव होता है (data/riyaz.db)
वीडियो ID, गाने का नाम, चुने हुए बोल की ID, टाइमिंग का फ़र्क. गाने का ऑडियो या वीडियो कभी नहीं. YouTube से आया नाम 30 दिन से पहले दोबारा लिया जाता है (YouTube API policy). हर browser की अपनी अलग सूची है, login अभी नहीं है.

## साथ गाओ (docs/flow.js)
1. गाना speaker पर बजता है, माइक सुनकर उसकी धुन का ग्राफ़ बनाता है. हर गाने में एक बार. सिर्फ़ सुर के नंबर इसी browser में रहते हैं, ऑडियो नहीं.
2. यूज़र "आ" गाकर अपना सप्तक मिलाता है.
3. Earphone पर गाना बिना रुके चलता है, दोनों ग्राफ़ साथ दिखते हैं. स्कोर = धुन वाली जगहों में से कितनी पर सुर आधे सुर के अंदर रहा. माइक में गाना आ रहा हो तो स्कोर नहीं दिया जाता.

## सीमाएँ
- धुन का ग्राफ़ अंदाज़ा है. तेज़ बाजे, कोरस या शोर में ग़लत हो सकता है. Commercial करने से पहले YouTube की शर्तों पर इस हिस्से की जाँच करानी होगी.
- YouTube search: 100 नई खोज प्रति दिन, पूरे ऐप के लिए (default quota). एक ही खोज 7 दिन cache से आती है.
- बोल LRCLIB (मुफ़्त, community) से आते हैं. Commercial करने से पहले बोल का लाइसेंस देखना होगा.
