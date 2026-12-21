
const url =
  'http://localhost:3001/auth/mobile/password-reset/confirm';

const body = {
  phone: '0710082727',
  resetToken: 'BvOWF8-JaWEtwe_krr9mlfsMvBeDOZCv45dDmRMMRn4',
  newPassword: 'Password123!',
  confirmPassword: 'Password123!',
};

async function sendConfirmRequest(requestNumber) {
  const start = Date.now();

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const result = await response.json();

    return {
      request: requestNumber,
      status: response.status,
      duration: `${Date.now() - start} ms`,
      response: result,
    };
  } catch (error) {
    return {
      request: requestNumber,
      error: error.message,
    };
  }
}

async function runTest() {
  console.log('Sending two simultaneous requests...');

  const results = await Promise.all([
    sendConfirmRequest(1),
    sendConfirmRequest(2),
  ]);

  console.log('\nResults:');
  console.dir(results, { depth: null });
}

runTest();
