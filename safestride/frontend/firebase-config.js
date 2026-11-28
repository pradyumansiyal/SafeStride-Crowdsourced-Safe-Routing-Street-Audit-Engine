const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
};

const STORAGE_KEY = "safestride.reports";
let firestoreCollectionPromise;

async function getFirestoreCollection() {
  if (!firestoreCollectionPromise) {
    firestoreCollectionPromise = Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    ]).then(([{ initializeApp }, { getFirestore, collection }]) => {
      const app = initializeApp(firebaseConfig);
      return collection(getFirestore(app), "reports");
    });
  }
  return firestoreCollectionPromise;
}

function readLocalReports() {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (!stored) return [];

  const reports = JSON.parse(stored);
  if (!Array.isArray(reports)) {
    throw new Error("Saved safety reports are not in the expected format.");
  }
  return reports;
}

export async function loadReports() {
  if (firebaseConfig.apiKey === "YOUR_API_KEY") {
    return readLocalReports();
  }

  const [{ getDocs }, reportsCollection] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    getFirestoreCollection(),
  ]);
  const snapshot = await getDocs(reportsCollection);
  return snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
}

export async function saveReport(report) {
  if (firebaseConfig.apiKey === "YOUR_API_KEY") {
    const reports = readLocalReports();
    const savedReport = {
      ...report,
      id: report.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    };
    reports.push(savedReport);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(reports));
    return savedReport;
  }

  const [{ addDoc }, reportsCollection] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    getFirestoreCollection(),
  ]);
  const { id } = await addDoc(reportsCollection, report);
  return { ...report, id };
}
