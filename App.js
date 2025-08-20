import React, { useState, useEffect, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithCustomToken, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, collection, addDoc, onSnapshot, query, serverTimestamp, doc, deleteDoc, setDoc } from 'firebase/firestore';

// Parse the Firebase config from the global variable
// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBJJNwJreXcYA5oQFZ0azwB51BqtaOlAx0",
  authDomain: "cs-trading-journal-01.firebaseapp.com",
  projectId: "cs-trading-journal-01",
  storageBucket: "cs-trading-journal-01.firebasestorage.app",
  messagingSenderId: "134728997045",
  appId: "1:134728997045:web:5a700a622bff60dd59c6fc",
  measurementId: "G-KYDFD0VDSV"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);

// A simple modal component for displaying messages to the user
const MessageModal = ({ content, onClose }) => {
  if (!content) return null;
  return (
    <div className="fixed inset-0 bg-gray-900 bg-opacity-75 flex items-center justify-center p-4 z-50">
      <div className="bg-gray-800 p-6 rounded-2xl shadow-xl border border-gray-700 max-w-sm w-full">
        <p className="text-white text-center mb-4">{content}</p>
        <button
          onClick={onClose}
          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-xl transition-all duration-300"
        >
          Close
        </button>
      </div>
    </div>
  );
};

const App = () => {
  // State for all transactions fetched from the database
  const [transactions, setTransactions] = useState([]);
  // State for the new transaction form inputs
  const [newTransaction, setNewTransaction] = useState({
    stock: '',
    tradeType: 'Call',
    transactionType: 'Buy',
    strikePrice: '',
    expDate: '',
    price: '',
    notes: '',
    dateTime: '',
    contracts: '',
    tradeId: '',
  });
  // State to manage loading and UI messages
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState(null);
  const [db, setDb] = useState(null);
  const [auth, setAuth] = useState(null);
  const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
  // State for the editing feature
  const [editingId, setEditingId] = useState(null);
  const [editedTransaction, setEditedTransaction] = useState(null);
  // State for the custom message modal
  const [transactionModalContent, setTransactionModalContent] = useState(null);

  // Function to calculate the duration between two dates in weeks, days, hours, or minutes
  const calculateDuration = (start, end) => {
    if (!start || !end) return 'N/A';
    const startDate = new Date(start);
    const endDate = new Date(end);
    const durationMs = endDate.getTime() - startDate.getTime();
    if (durationMs < 0) return 'Invalid dates';

    const seconds = Math.floor(durationMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const weeks = Math.floor(days / 7);

    if (weeks > 0) return `${weeks} week${weeks > 1 ? 's' : ''}`;
    if (days > 0) return `${days} day${days > 1 ? 's' : ''}`;
    if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''}`;
    return `${minutes} minute${minutes > 1 ? 's' : ''}`;
  };

  // Helper function to get the start of the week (Monday) from a given date
  const getWeekStart = (date) => {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    const startOfWeek = new Date(d.setDate(diff));
    return startOfWeek.toISOString().split('T')[0];
  };

  // Use useMemo to process transactions into trades and calculate P&L. This memoized function prevents
  // recalculations on every render unless the transactions array changes.
  const { trades, dailyPnl, weeklyPnl, monthlyPnl } = useMemo(() => {
    const tradesMap = new Map();
    const daily = {};
    const weekly = {};
    const monthly = {};

    // Sort transactions by date and time to process them chronologically
    const sortedTransactions = [...transactions].sort((a, b) => new Date(a.dateTime) - new Date(b.dateTime));

    sortedTransactions.forEach(transaction => {
      // Use the provided tradeId, or fall back to the transaction ID for new trades
      const tradeId = transaction.tradeId || transaction.id;

      if (!tradesMap.has(tradeId)) {
        tradesMap.set(tradeId, {
          id: tradeId,
          stock: transaction.stock,
          tradeType: transaction.tradeType,
          strikePrice: transaction.strikePrice,
          expDate: transaction.expDate,
          transactions: [],
          contractsBought: 0,
          contractsSold: 0,
          totalCost: 0,
          totalRevenue: 0,
          status: 'Open',
          firstEntryDate: null,
          lastExitDate: null,
        });
      }

      const trade = tradesMap.get(tradeId);
      trade.transactions.push(transaction);

      const contracts = parseInt(transaction.contracts);
      const price = parseFloat(transaction.price);

      if (transaction.transactionType === 'Buy') {
        trade.contractsBought += contracts;
        trade.totalCost += contracts * price;
      } else if (transaction.transactionType === 'Sell') {
        trade.contractsSold += contracts;
        trade.totalRevenue += contracts * price;
      }

      if (transaction.dateTime) {
        if (!trade.firstEntryDate || new Date(transaction.dateTime) < new Date(trade.firstEntryDate)) {
          trade.firstEntryDate = transaction.dateTime;
        }
        if (transaction.transactionType === 'Sell' && (!trade.lastExitDate || new Date(transaction.dateTime) > new Date(trade.lastExitDate))) {
          trade.lastExitDate = transaction.dateTime;
        }
      }
    });

    const tradesArray = Array.from(tradesMap.values());
    tradesArray.forEach(trade => {
      trade.remainingContracts = trade.contractsBought - trade.contractsSold;
      trade.avgEntryPrice = trade.contractsBought > 0 ? trade.totalCost / trade.contractsBought : 0;
      trade.pnl = trade.totalRevenue - trade.totalCost;
      trade.pnlPct = trade.totalCost > 0 ? (trade.pnl / trade.totalCost) * 100 : 0;
      trade.isClosed = trade.remainingContracts === 0;

      if (trade.isClosed) {
        trade.status = trade.pnl > 0 ? 'Closed - Profit' : trade.pnl < 0 ? 'Closed - Loss' : 'Closed';

        const exitDate = new Date(trade.lastExitDate);
        if (!isNaN(exitDate.getTime())) {
          const dayKey = exitDate.toISOString().split('T')[0];
          const weekKey = getWeekStart(exitDate);
          const monthKey = `${exitDate.getFullYear()}-${(exitDate.getMonth() + 1).toString().padStart(2, '0')}`;

          daily[dayKey] = {
            pnl: (daily[dayKey]?.pnl || 0) + trade.pnl,
            cost: (daily[dayKey]?.cost || 0) + trade.totalCost
          };
          weekly[weekKey] = {
            pnl: (weekly[weekKey]?.pnl || 0) + trade.pnl,
            cost: (weekly[weekKey]?.cost || 0) + trade.totalCost
          };
          monthly[monthKey] = {
            pnl: (monthly[monthKey]?.pnl || 0) + trade.pnl,
            cost: (monthly[monthKey]?.cost || 0) + trade.totalCost
          };
        }
      }
    });

    // Sort the P&L summaries by date
    const sortedDaily = Object.fromEntries(Object.entries(daily).sort());
    const sortedWeekly = Object.fromEntries(Object.entries(weekly).sort());
    const sortedMonthly = Object.fromEntries(Object.entries(monthly).sort());

    return {
      trades: tradesArray.sort((a, b) => new Date(b.firstEntryDate) - new Date(a.firstEntryDate)),
      dailyPnl: sortedDaily,
      weeklyPnl: sortedWeekly,
      monthlyPnl: sortedMonthly
    };
  }, [transactions]);


  // Initialize Firebase and set up authentication
  useEffect(() => {
    if (Object.keys(firebaseConfig).length > 0) {
      const app = initializeApp(firebaseConfig);
      const firestoreDb = getFirestore(app);
      const authInstance = getAuth(app);
      setDb(firestoreDb);
      setAuth(authInstance);

      const signIn = async () => {
        try {
          const authToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;
          if (authToken) {
            await signInWithCustomToken(authInstance, authToken);
          } else {
            await signInAnonymously(authInstance);
          }
        } catch (error) {
          console.error("Firebase Auth error:", error);
          setTransactionModalContent(`Firebase Auth error: ${error.message}`);
        }
      };
      signIn();
    }
  }, [appId]);

  // Listen for auth state changes and fetch data
  useEffect(() => {
    if (auth && db) {
      const unsubscribe = onAuthStateChanged(auth, (user) => {
        if (user) {
          setUserId(user.uid);
          // Set up a Firestore query to get all trade entries for the current user
          const q = query(collection(db, `artifacts/${appId}/users/${user.uid}/tradeEntries`));
          const unsubscribeSnapshot = onSnapshot(q, (snapshot) => {
            const entries = snapshot.docs.map(doc => ({
              id: doc.id,
              ...doc.data()
            }));

            // --- FIX FOR DATA SYNC ISSUE ---
            // This logic is now more robust to handle both old and new data formats
            const allTransactions = [];
            entries.forEach(entry => {
              if (entry.contracts && entry.transactionType) {
                // This is a new, transaction-based entry. Add it directly.
                allTransactions.push(entry);
              } else if (entry.entryPrice && entry.exitPrice) {
                // This is an old, single-entry closed trade.
                allTransactions.push({
                  id: `${entry.id}-buy`,
                  stock: entry.stock,
                  tradeType: entry.tradeType,
                  strikePrice: entry.strikePrice || '',
                  expDate: entry.expDate || '',
                  price: entry.entryPrice,
                  notes: entry.notes,
                  dateTime: entry.entryDateTime,
                  contracts: entry.numberOfContracts || 1,
                  tradeId: entry.id,
                  transactionType: 'Buy',
                });
                allTransactions.push({
                  id: `${entry.id}-sell`,
                  stock: entry.stock,
                  tradeType: entry.tradeType,
                  strikePrice: entry.strikePrice || '',
                  expDate: entry.expDate || '',
                  price: entry.exitPrice,
                  notes: '',
                  dateTime: entry.exitDateTime,
                  contracts: entry.numberOfContracts || 1,
                  tradeId: entry.id,
                  transactionType: 'Sell',
                });
              } else if (entry.entryPrice) {
                // This is an old, single-entry open trade.
                allTransactions.push({
                  id: `${entry.id}-buy`,
                  stock: entry.stock,
                  tradeType: entry.tradeType,
                  strikePrice: entry.strikePrice || '',
                  expDate: entry.expDate || '',
                  price: entry.entryPrice,
                  notes: entry.notes,
                  dateTime: entry.entryDateTime,
                  contracts: entry.numberOfContracts || 1,
                  tradeId: entry.id,
                  transactionType: 'Buy',
                });
              }
            });
            // --- END OF FIX ---

            setTransactions(allTransactions);
            setLoading(false);
          }, (error) => {
            console.error("Failed to fetch trade entries:", error);
            setTransactionModalContent(`Failed to fetch trade entries: ${error.message}`);
            setLoading(false);
          });
          return unsubscribeSnapshot;
        } else {
          setUserId(null);
          setTransactions([]);
          setLoading(false);
        }
      });
      return () => unsubscribe();
    }
  }, [auth, db, appId]);


  // Handle form input changes for new transaction
  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setNewTransaction(prev => ({ ...prev, [name]: value }));
  };

  const handleEditInputChange = (e) => {
    const { name, value } = e.target;
    setEditedTransaction(prev => ({ ...prev, [name]: value }));
  };

  const handleAddTransaction = async (e) => {
    e.preventDefault();
    if (!userId) {
      setTransactionModalContent("You must be authenticated to add a transaction.");
      return;
    }
    if (!newTransaction.dateTime) {
      setTransactionModalContent("Please enter a date and time for the transaction.");
      return;
    }

    try {
      const tradeId = newTransaction.tradeId || doc(collection(db, `artifacts/${appId}/users/${userId}/tradeEntries`)).id;

      await addDoc(collection(db, `artifacts/${appId}/users/${userId}/tradeEntries`), {
        ...newTransaction,
        timestamp: serverTimestamp(),
        price: parseFloat(newTransaction.price),
        contracts: parseInt(newTransaction.contracts),
        tradeId: tradeId,
      });

      setTransactionModalContent("Transaction added successfully!");
      setNewTransaction({
        stock: '',
        tradeType: 'Call',
        transactionType: 'Buy',
        strikePrice: '',
        expDate: '',
        price: '',
        notes: '',
        dateTime: '',
        contracts: '',
        tradeId: '',
      });
    } catch (e) {
      console.error("Error adding document: ", e);
      setTransactionModalContent(`Error adding document: ${e.message}`);
    }
  };

  const handleUpdateTransaction = async (id) => {
    if (!userId || !editedTransaction) return;
    try {
      await setDoc(doc(db, `artifacts/${appId}/users/${userId}/tradeEntries`, id), {
        ...editedTransaction,
        price: parseFloat(editedTransaction.price),
        contracts: parseInt(editedTransaction.contracts),
      }, { merge: true });
      setEditingId(null);
      setEditedTransaction(null);
      setTransactionModalContent("Transaction updated successfully!");
    } catch (e) {
      console.error("Error updating document: ", e);
      setTransactionModalContent(`Error updating document: ${e.message}`);
    }
  };

  const handleDeleteTransaction = async (id) => {
    if (!userId) return;
    try {
      await deleteDoc(doc(db, `artifacts/${appId}/users/${userId}/tradeEntries`, id));
      setTransactionModalContent("Transaction deleted successfully!");
    } catch (e) {
      console.error("Error removing document: ", e);
      setTransactionModalContent(`Error removing document: ${e.message}`);
    }
  };

  const handleClosePosition = async (tradeId) => {
    const trade = trades.find(t => t.id === tradeId);
    if (!trade || trade.remainingContracts <= 0) {
      setTransactionModalContent("No open contracts to close for this trade.");
      return;
    }

    const newSellTransaction = {
      stock: trade.stock,
      tradeType: trade.tradeType,
      transactionType: 'Sell',
      strikePrice: trade.strikePrice,
      expDate: trade.expDate,
      price: '',
      notes: `Closing remaining ${trade.remainingContracts} contracts for trade ${trade.stock}`,
      dateTime: '',
      contracts: trade.remainingContracts,
      tradeId: tradeId,
    };

    setNewTransaction(newSellTransaction);
    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  };

  const exportToCsv = () => {
    if (transactions.length === 0) {
      setTransactionModalContent('No transactions to export.');
      return;
    }

    const headers = ["ID", "Trade ID", "Transaction Type", "Stock", "Trade Type", "Contracts", "Price", "Strike Price", "Expiration Date", "Notes", "Date/Time"];
    const csvRows = [headers.join(',')];

    transactions.forEach(transaction => {
      const notes = `"${(transaction.notes || '').replace(/"/g, '""')}"`;
      const row = [
        transaction.id || '',
        transaction.tradeId || '',
        transaction.transactionType || '',
        transaction.stock || '',
        transaction.tradeType || '',
        transaction.contracts || '',
        transaction.price || '',
        transaction.strikePrice || '',
        transaction.expDate || '',
        notes,
        transaction.dateTime || ''
      ].map(value => `"${value}"`).join(',');
      csvRows.push(row);
    });

    const csvString = csvRows.join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'trading_journal_transactions.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const startEditing = (transaction) => {
    setEditingId(transaction.id);
    setEditedTransaction({ ...transaction });
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditedTransaction(null);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-900 text-white">
        <div className="flex flex-col items-center p-8 bg-gray-800 rounded-2xl shadow-lg">
          <svg className="animate-spin h-8 w-8 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          <span className="mt-4 text-sm font-medium">Loading...</span>
        </div>
      </div>
    );
  }

  const formatPnl = (pnl) => {
    const formatted = pnl.toFixed(2);
    return `${pnl >= 0 ? '+' : ''}${formatted}`;
  };

  const formatPnlPct = (pnl, cost) => {
    if (cost === 0) return 'N/A';
    const percentage = (pnl / cost) * 100;
    const formatted = percentage.toFixed(2);
    return `${percentage >= 0 ? '+' : ''}${formatted}`;
  };

  return (
    <div className="min-h-screen bg-gray-900 text-white p-4 sm:p-8 font-['Arial'] flex flex-col items-center">
      <MessageModal
        content={transactionModalContent}
        onClose={() => setTransactionModalContent(null)}
      />
      <div className="w-full max-w-4xl">
        <h1 className="text-4xl sm:text-5xl font-extrabold text-center mb-8 bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-purple-600">Trading Journal</h1>

        <p className="text-center text-sm text-gray-400 mb-6">User ID: {userId}</p>

        {/* P&L Summary Section */}
        <div className="bg-gray-800 p-6 sm:p-8 rounded-2xl shadow-xl mb-10 border border-gray-700">
          <h2 className="text-2xl font-bold mb-6 text-center text-white">P&L Summary</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-gray-700 p-4 rounded-xl shadow-md">
              <h3 className="text-lg font-semibold text-white mb-2">Daily P&L</h3>
              <ul className="text-sm space-y-1">
                {Object.entries(dailyPnl).map(([date, data]) => (
                  <li key={date} className="flex justify-between items-center">
                    <span>{date}</span>
                    <span className={data.pnl >= 0 ? 'text-green-400' : 'text-red-400'}>${formatPnl(data.pnl)} ({formatPnlPct(data.pnl, data.cost)}%)</span>
                  </li>
                ))}
              </ul>
              {Object.keys(dailyPnl).length === 0 && <p className="text-gray-400 text-sm">No closed trades for the day.</p>}
            </div>
            <div className="bg-gray-700 p-4 rounded-xl shadow-md">
              <h3 className="text-lg font-semibold text-white mb-2">Weekly P&L</h3>
              <ul className="text-sm space-y-1">
                {Object.entries(weeklyPnl).map(([date, data]) => (
                  <li key={date} className="flex justify-between items-center">
                    <span>Week of {date}</span>
                    <span className={data.pnl >= 0 ? 'text-green-400' : 'text-red-400'}>${formatPnl(data.pnl)} ({formatPnlPct(data.pnl, data.cost)}%)</span>
                  </li>
                ))}
              </ul>
              {Object.keys(weeklyPnl).length === 0 && <p className="text-gray-400 text-sm">No closed trades for the week.</p>}
            </div>
            <div className="bg-gray-700 p-4 rounded-xl shadow-md">
              <h3 className="text-lg font-semibold text-white mb-2">Monthly P&L</h3>
              <ul className="text-sm space-y-1">
                {Object.entries(monthlyPnl).map(([date, data]) => (
                  <li key={date} className="flex justify-between items-center">
                    <span>{date}</span>
                    <span className={data.pnl >= 0 ? 'text-green-400' : 'text-red-400'}>${formatPnl(data.pnl)} ({formatPnlPct(data.pnl, data.cost)}%)</span>
                  </li>
                ))}
              </ul>
              {Object.keys(monthlyPnl).length === 0 && <p className="text-gray-400 text-sm">No closed trades for the month.</p>}
            </div>
          </div>
        </div>

        {/* Log a New Transaction Form */}
        <div className="bg-gray-800 p-6 sm:p-8 rounded-2xl shadow-xl mb-10 border border-gray-700">
          <h2 className="text-2xl font-bold mb-6 text-center text-white">Log a New Transaction</h2>
          <form onSubmit={handleAddTransaction} className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {/* Transaction Type */}
            <div className="flex flex-col">
              <label htmlFor="transactionType" className="text-sm font-medium text-gray-300 mb-1">Transaction Type</label>
              <select
                id="transactionType"
                name="transactionType"
                value={newTransaction.transactionType}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Buy">Buy</option>
                <option value="Sell">Sell</option>
              </select>
            </div>
            {/* Existing Trade ID */}
            <div className="flex flex-col">
              <label htmlFor="tradeId" className="text-sm font-medium text-gray-300 mb-1">Add to Existing Trade (Optional)</label>
              <select
                id="tradeId"
                name="tradeId"
                value={newTransaction.tradeId}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Start New Trade</option>
                {trades.filter(t => !t.isClosed).map(trade => (
                  <option key={trade.id} value={trade.id}>
                    {trade.stock} {trade.tradeType !== 'Stock' ? `$${trade.strikePrice}` : ''} ({trade.remainingContracts} contracts)
                  </option>
                ))}
              </select>
            </div>
            {/* Stock Symbol */}
            <div className="flex flex-col">
              <label htmlFor="stock" className="text-sm font-medium text-gray-300 mb-1">Stock Symbol</label>
              <input
                type="text"
                id="stock"
                name="stock"
                value={newTransaction.stock}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="e.g., AAPL"
                required
              />
            </div>
            {/* Trade Type */}
            <div className="flex flex-col">
              <label htmlFor="tradeType" className="text-sm font-medium text-gray-300 mb-1">Trade Type</label>
              <select
                id="tradeType"
                name="tradeType"
                value={newTransaction.tradeType}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Call">Call</option>
                <option value="Put">Put</option>
                <option value="Stock">Stock</option>
              </select>
            </div>
            {newTransaction.tradeType !== 'Stock' && (
              <>
                {/* Strike Price */}
                <div className="flex flex-col">
                  <label htmlFor="strikePrice" className="text-sm font-medium text-gray-300 mb-1">Strike Price ($)</label>
                  <input
                    type="number"
                    id="strikePrice"
                    name="strikePrice"
                    value={newTransaction.strikePrice}
                    onChange={handleInputChange}
                    className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g., 215"
                    step="0.01"
                    required={newTransaction.tradeType !== 'Stock'}
                  />
                </div>
                {/* Expiration Date */}
                <div className="flex flex-col">
                  <label htmlFor="expDate" className="text-sm font-medium text-gray-300 mb-1">Expiration Date</label>
                  <input
                    type="date"
                    id="expDate"
                    name="expDate"
                    value={newTransaction.expDate}
                    onChange={handleInputChange}
                    className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required={newTransaction.tradeType !== 'Stock'}
                  />
                </div>
              </>
            )}
            {/* Contracts */}
            <div className="flex flex-col">
              <label htmlFor="contracts" className="text-sm font-medium text-gray-300 mb-1">Number of Contracts</label>
              <input
                type="number"
                id="contracts"
                name="contracts"
                value={newTransaction.contracts}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="e.g., 5"
                step="1"
                min="1"
                required
              />
            </div>
            {/* Price */}
            <div className="flex flex-col">
              <label htmlFor="price" className="text-sm font-medium text-gray-300 mb-1">Price ($)</label>
              <input
                type="number"
                id="price"
                name="price"
                value={newTransaction.price}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="e.g., 150.25"
                step="0.01"
                required
              />
            </div>
            {/* Date & Time */}
            <div className="flex flex-col">
              <label htmlFor="dateTime" className="text-sm font-medium text-gray-300 mb-1">Date & Time</label>
              <input
                type="datetime-local"
                id="dateTime"
                name="dateTime"
                value={newTransaction.dateTime}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
            {/* Notes */}
            <div className="sm:col-span-2 flex flex-col">
              <label htmlFor="notes" className="text-sm font-medium text-gray-300 mb-1">Notes / Rationale</label>
              <textarea
                id="notes"
                name="notes"
                value={newTransaction.notes}
                onChange={handleInputChange}
                className="bg-gray-700 text-white p-3 rounded-xl border border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="Explain your reasoning for this transaction..."
                rows="3"
              ></textarea>
            </div>
            {/* Submit Button */}
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded-xl transition-all duration-300 ease-in-out transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:ring-offset-gray-900 shadow-lg"
              >
                Add Transaction
              </button>
            </div>
          </form>
        </div>

        {/* Trade Journal Entries */}
        <div className="bg-gray-800 p-6 sm:p-8 rounded-2xl shadow-xl border border-gray-700">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-2xl font-bold text-white">Journal Entries (Grouped by Trade)</h2>
            <button
              onClick={exportToCsv}
              className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-4 rounded-xl transition-all duration-300 ease-in-out transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 focus:ring-offset-gray-900"
            >
              Export All Transactions
            </button>
          </div>
          {trades.length > 0 ? (
            <div className="space-y-6">
              {trades.map((trade) => (
                <div key={trade.id} className="bg-gray-700 p-4 rounded-xl shadow-md space-y-4">
                  {/* Trade Summary Header */}
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center">
                    <div className="flex-grow">
                      <div className="flex items-center flex-wrap">
                        <span className={`text-xl font-bold mr-2 text-blue-400`}>
                          {trade.stock}
                        </span>
                        {trade.tradeType !== 'Stock' && (
                          <span className="text-xl font-bold mr-2 text-white">
                            ${trade.strikePrice}
                          </span>
                        )}
                        <span className={`text-sm px-2 py-1 rounded-full font-semibold mr-2 ${trade.tradeType === 'Call' ? 'bg-blue-700 text-blue-100' : trade.tradeType === 'Put' ? 'bg-purple-700 text-purple-100' : 'bg-green-600 text-white'}`}>
                          {trade.tradeType.toUpperCase()}
                        </span>
                        {trade.tradeType !== 'Stock' && (
                          <span className="text-sm font-medium text-gray-300">
                            {trade.expDate}
                          </span>
                        )}
                      </div>
                      <p className="text-gray-300 text-sm mt-1">
                        <span className="font-medium">Status:</span> {trade.isClosed ? 'Closed' : 'Open'}
                        {trade.isClosed && trade.lastExitDate && (
                          <>
                            &nbsp;• <span className="font-medium">Duration:</span> {calculateDuration(trade.firstEntryDate, trade.lastExitDate)}
                          </>
                        )}
                      </p>
                      <p className="text-gray-300 text-sm mt-1">
                        <span className="font-medium">Contracts:</span> {trade.contractsBought} bought, {trade.contractsSold} sold
                      </p>
                      <p className="text-gray-300 text-sm mt-1">
                        <span className="font-medium">Avg Entry Price:</span> ${trade.avgEntryPrice.toFixed(2)}
                      </p>
                      <p className="text-lg font-semibold mt-2">
                        <span className="font-medium">P&L:</span>
                        <span className={`ml-2 ${trade.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                          ${formatPnl(trade.pnl)} ({trade.pnlPct.toFixed(2)}%)
                        </span>
                      </p>
                    </div>
                    {trade.remainingContracts > 0 && (
                      <button
                        onClick={() => handleClosePosition(trade.id)}
                        className="bg-yellow-500 hover:bg-yellow-600 text-white font-bold py-2 px-4 rounded-xl mt-4 sm:mt-0 transition-all duration-300 ease-in-out transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                      >
                        Close Position ({trade.remainingContracts})
                      </button>
                    )}
                  </div>

                  {/* Transaction List */}
                  <div className="space-y-2 border-t border-gray-600 pt-4">
                    <h3 className="text-lg font-bold text-white mb-2">Transactions</h3>
                    {trade.transactions.sort((a, b) => new Date(a.dateTime) - new Date(b.dateTime)).map(transaction => (
                      <div key={transaction.id} className="bg-gray-600 p-3 rounded-lg shadow-inner flex flex-col sm:flex-row justify-between items-start sm:items-center">
                        {editingId === transaction.id ? (
                          <form onSubmit={(e) => { e.preventDefault(); handleUpdateTransaction(transaction.id); }} className="flex-grow grid grid-cols-1 md:grid-cols-2 gap-2 w-full">
                            {/* Edit form fields */}
                            <div className="flex flex-col">
                              <label className="text-xs font-medium text-gray-300">Type</label>
                              <select
                                name="transactionType"
                                value={editedTransaction.transactionType}
                                onChange={handleEditInputChange}
                                className="bg-gray-500 text-white p-1 rounded-md text-sm"
                              >
                                <option value="Buy">Buy</option>
                                <option value="Sell">Sell</option>
                              </select>
                            </div>
                            <div className="flex flex-col">
                              <label className="text-xs font-medium text-gray-300">Contracts</label>
                              <input
                                type="number"
                                name="contracts"
                                value={editedTransaction.contracts}
                                onChange={handleEditInputChange}
                                className="bg-gray-500 text-white p-1 rounded-md text-sm"
                                required
                              />
                            </div>
                            <div className="flex flex-col">
                              <label className="text-xs font-medium text-gray-300">Price</label>
                              <input
                                type="number"
                                name="price"
                                value={editedTransaction.price}
                                onChange={handleEditInputChange}
                                className="bg-gray-500 text-white p-1 rounded-md text-sm"
                                step="0.01"
                                required
                              />
                            </div>
                            <div className="flex flex-col">
                              <label className="text-xs font-medium text-gray-300">Date/Time</label>
                              <input
                                type="datetime-local"
                                name="dateTime"
                                value={editedTransaction.dateTime}
                                onChange={handleEditInputChange}
                                className="bg-gray-500 text-white p-1 rounded-md text-sm"
                                required
                              />
                            </div>
                            <div className="flex flex-col md:col-span-2">
                              <label className="text-xs font-medium text-gray-300">Notes</label>
                              <textarea
                                name="notes"
                                value={editedTransaction.notes}
                                onChange={handleEditInputChange}
                                className="bg-gray-500 text-white p-1 rounded-md text-sm"
                                rows="1"
                              ></textarea>
                            </div>

                            <div className="md:col-span-2 flex justify-end space-x-2 mt-2">
                              <button type="button" onClick={cancelEditing} className="bg-gray-500 hover:bg-gray-600 text-white text-sm font-bold py-1 px-2 rounded-lg">Cancel</button>
                              <button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold py-1 px-2 rounded-lg">Save</button>
                            </div>
                          </form>
                        ) : (
                          // Read-only view of a transaction
                          <>
                            <div className="flex-grow flex flex-col">
                              <span className={`text-md font-semibold ${transaction.transactionType === 'Buy' ? 'text-green-300' : 'text-red-300'}`}>
                                {transaction.transactionType} {transaction.contracts} contracts @ ${transaction.price}
                              </span>
                              <span className="text-xs text-gray-400 mt-1">
                                {new Date(transaction.dateTime).toLocaleString()}
                              </span>
                              {transaction.notes && (
                                <span className="text-sm text-gray-400 mt-1 italic">
                                  Notes: {transaction.notes}
                                </span>
                              )}
                              <span className="text-xs text-gray-400 mt-1">
                                Trade ID: {transaction.tradeId || transaction.id}
                              </span>
                            </div>
                            <div className="flex-shrink-0 mt-2 sm:mt-0 flex space-x-2">
                              <button onClick={() => startEditing(transaction)} className="bg-yellow-500 hover:bg-yellow-600 text-white font-bold p-1 rounded-lg transition-all duration-300 ease-in-out">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" /></svg>
                              </button>
                              <button onClick={() => handleDeleteTransaction(transaction.id)} className="bg-red-500 hover:bg-red-600 text-white font-bold p-1 rounded-lg transition-all duration-300 ease-in-out">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm6 0a1 1 0 11-2 0v6a1 1 0 112 0V8z" clipRule="evenodd" /></svg>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-center text-gray-400">No trade entries yet. Add one above!</p>
          )}
        </div>
      </div>
    </div>
  );
};

export default App;
