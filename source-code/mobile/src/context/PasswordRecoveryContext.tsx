import { createContext, useContext, useState } from "react";

import type { PasswordRecoveryUserType } from "@/utils/passwordRecovery";

interface PasswordRecoveryContextValue {
  userType: PasswordRecoveryUserType | null;
  phoneNumber: string;
  nic: string;
  resetToken: string | null;
  startRecovery: (
    userType: PasswordRecoveryUserType,
    phoneNumber: string,
    nic: string,
  ) => void;
  setResetToken: (resetToken: string) => void;
  clearRecovery: () => void;
}

const PasswordRecoveryContext =
  createContext<PasswordRecoveryContextValue | null>(null);

export function PasswordRecoveryProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [userType, setUserType] = useState<PasswordRecoveryUserType | null>(
    null,
  );
  const [phoneNumber, setPhoneNumber] = useState("");
  const [nic, setNic] = useState("");
  const [resetToken, setResetToken] = useState<string | null>(null);

  function startRecovery(
    nextUserType: PasswordRecoveryUserType,
    nextPhoneNumber: string,
    nextNic: string,
  ) {
    setUserType(nextUserType);
    setPhoneNumber(nextPhoneNumber);
    setNic(nextNic);
    setResetToken(null);
  }

  function storeResetToken(nextResetToken: string) {
    setResetToken(nextResetToken);
  }

  function clearRecovery() {
    setUserType(null);
    setPhoneNumber("");
    setNic("");
    setResetToken(null);
  }

  return (
    <PasswordRecoveryContext.Provider
      value={{
        userType,
        phoneNumber,
        nic,
        resetToken,
        startRecovery,
        setResetToken: storeResetToken,
        clearRecovery,
      }}
    >
      {children}
    </PasswordRecoveryContext.Provider>
  );
}

export function usePasswordRecovery() {
  const context = useContext(PasswordRecoveryContext);
  if (!context) {
    throw new Error(
      "usePasswordRecovery must be used within PasswordRecoveryProvider.",
    );
  }
  return context;
}
