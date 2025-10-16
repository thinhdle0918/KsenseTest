const API_KEY = 'ak_7b76f911d0b87bb8a4479ff9a1984b60d6c8c003dcfbb2f3';

const MAX_RETRIES = 10;
const INITIAL_DELAY_MS = 1000; // 1 second

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchWithRetry(url, headers = {}, retries = MAX_RETRIES, delay = INITIAL_DELAY_MS) {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const response = await fetch(url, { headers });
            if (response.ok) {
                return await response.json(); // success
            }

            const status = response.status;

            if (status === 429) {
                const retryAfterHeader = response.headers.get('retry-after');
                const retryAfter = retryAfterHeader ? parseInt(retryAfterHeader) * 1000 : delay;
                console.warn(`429 Rate Limited. Retrying after ${retryAfter}ms...`);
                await sleep(retryAfter);
            } else if (status >= 500 && status <= 503) {
                console.warn(`Server Error (${status}). Retrying attempt ${attempt}/${retries}...`);
                await sleep(delay * attempt); // Exponential backoff
            } else {
                console.error(`Request failed with status ${status}`);
                throw new Error(`Request failed with status ${status}`);
            }
        } catch (error) {
            console.warn(`Fetch error on attempt ${attempt}/${retries}:`, error);
            if (attempt === retries) throw new Error('Exceeded maximum retry attempts');
            await sleep(delay * attempt);
        }
    }

    throw new Error('Exceeded maximum retry attempts');
}


async function fetchAllPatients(allPatients) {
    const headers = {
        'x-api-key': API_KEY
    };

    let page = 1;
    const limit = 10;
    let hasNext = true;
    const API_URL = 'https://assessment.ksensetech.com/api/patients';

    while (hasNext) {
        const fullUrl = `${API_URL}?page=${page}&limit=${limit}`;
        console.log(`Fetching page ${page}...`);

        try {
            const data = await fetchWithRetry(fullUrl, headers);
            const replyCase = data.data == undefined;
            const patientData = replyCase ? data.patients : data.data;
            allPatients.push(...patientData);

            if (replyCase) {
                const total = Math.ceil(data.total_records / limit);
                hasNext = page != total;
            } else {
                hasNext = data.pagination.hasNext;
            }
            page++;
            await sleep(1000);
        } catch (err) {
            console.error(`Failed to fetch page ${page}:`, err.message);
            break;
        }
    }

    console.log(`Fetched ${allPatients.length} patients total.`);
}

function getBPScore(bpString) {
    if (typeof bpString !== 'string' || !bpString.includes('/')) return 0;

    const [systolicStr, diastolicStr] = bpString.split('/');
    const systolic = parseInt(systolicStr);
    const diastolic = parseInt(diastolicStr);

    if (isNaN(systolic) || isNaN(diastolic)) return 0;
    if (systolic >= 140 || diastolic >= 90) return 3;
    if ((systolic >= 130 && systolic <= 139) || (diastolic >= 80 && diastolic <= 89)) return 2;
    if ((systolic >= 120 && systolic <= 129) && diastolic < 80) return 1;
    if (systolic < 120 && diastolic < 80) return 0;
    return 0;
}

function getTempScore(temp) {
    const temperature = parseFloat(temp);
    if (isNaN(temperature)) return 0;

    if (temperature <= 99.5) return 0;
    if (temperature >= 99.6 && temperature <= 100.9) return 1;
    if (temperature >= 101.0) return 2;
    return 0;
}

function getAgeScore(age) {
    const ageNum = parseInt(age);
    if (isNaN(ageNum)) return 0;

    if (ageNum < 40) return 0;
    if (ageNum >= 40 && ageNum <= 65) return 1;
    if (ageNum > 65) return 2;
    return 0;
}

function sendResult(results) {
    fetch('https://assessment.ksensetech.com/api/submit-assessment', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': API_KEY
            },
            body: JSON.stringify(results)
        })
        .then(response => response.json())
        .then(data => {
            console.log('Assessment Results:', data);
            console.log(data.results.feedback.strengths);
            console.log(data.results.feedback.issues);
        });
}

async function getScore() {
    let allPatients = [];

    await fetchAllPatients(allPatients);

    let results = {
        high_risk_patients: [],
        fever_patients: [],
        data_quality_issues: []
    };

    for (let patient of allPatients) {
        const bpRaw = patient.blood_pressure;
        const tempRaw = patient.temperature;
        const ageRaw = patient.age;

        const bpScore = getBPScore(patient.blood_pressure);
        const tempScore = getTempScore(patient.temperature);
        const ageScore = getAgeScore(patient.age);

        const totalScore = bpScore + tempScore + ageScore;

        if (totalScore >= 4) {
            results.high_risk_patients.push(patient.patient_id);
        }

        const numericTemp = parseFloat(tempRaw);
        if (!isNaN(numericTemp) && numericTemp >= 99.6) {
            results.fever_patients.push(patient.patient_id);
        }

        const bpInvalid = (typeof bpRaw !== 'string') || !bpRaw.includes('/') ||
            isNaN(parseInt(bpRaw.split('/')[0])) ||
            isNaN(parseInt(bpRaw.split('/')[1]));

        const ageNum = parseInt(ageRaw);
        const ageInvalid = ageRaw === null || typeof ageRaw === 'undefined' || isNaN(ageNum);

        const tempNum = parseFloat(tempRaw);
        const tempInvalid = typeof tempRaw !== 'number' && isNaN(tempNum);

        if (bpInvalid || ageInvalid || tempInvalid) {
            results.data_quality_issues.push(patient.patient_id);
        }

    }
    sendResult(results);
}

getScore();