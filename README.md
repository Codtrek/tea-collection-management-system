# 🍃 Tea Collection Management System

> **Prepared by Codtrek** 
>
> A centralized digital platform modernizing Sri Lanka's tea supply chain-connecting tea estate owners, field managers, collection agents, and factories with offline-first mobile capabilities and automated payment workflows.

## 📋 Table of Contents

* [Overview & Problem Statement](#-overview--problem-statement)

* [Core Features & Workflows](#-core-features--workflows)

* [User Roles & Permissions](#-user-roles--permissions)

* [System Architecture & Tech Stack](#-system-architecture--tech-stack)

* [Repository Structure](#-repository-structure)

* [Getting Started](#-getting-started)

  * [Prerequisites](#prerequisites)

  * [Environment Configuration](#environment-configuration)

  * [Local Setup & Installation](#local-setup--installation)

* [Testing & Quality Assurance](#-testing--quality-assurance)

* [Project Roadmap & Deliverables](#-project-roadmap--deliverables)

* [Contributors](#-contributors)

* [License](#-license)

## 📖 Overview & Problem Statement

Despite rapid global digital transformation, Sri Lanka's tea industry still relies heavily on manual paper-based ledgers and phone calls for daily green leaf collection. This fragmented approach leads to:

* Inaccurate record-keeping and data duplication.

* Weight disputes between estate managers, collection agents, and factory receiving officers.

* Delayed communication and lack of financial transparency across the supply chain.

The **Tea Collection Management System** replaces manual processes with a single source of truth—spanning a **React Native mobile app** for field operations and a **React (Vite) web portal** for factory administration.

### Business Model

* **Tea Estate Owners:** Free access at all times to encourage full supplier-side adoption.

* **Tea Factories:** B2B SaaS subscription (**Standard Plan** at LKR 10,000/month and **Pro Plan** at LKR 15,000/month).

## ✨ Core Features & Workflows

* **End-to-End Delivery State Machine:** Enforces a strict, auditable lifecycle for every collection request:

  ```
  Submitted ──▶ Approved ──▶ Agent Assigned ──▶ Collected ──▶ Confirmed
  
  ```

* **Offline-First Field Operations:** Field users can log daily plucking records, collection weights, and photographic evidence offline via **SQLite**, with automatic background synchronization to **PostgreSQL** and **Cloudinary** once connectivity returns.

* **Dispute Prevention & Verification:**

  * Mandatory photographic evidence capture at collection and factory receiving stages.

  * On-device estate owner confirmation of measured weights at the point of collection.

  * Automated weight mismatch comparison and structured complaint workflows.

* **Tea Grading & Automated Payroll/Payouts:**

  * Factory receiving officers classify green leaf batches into **Super** or **Normal** grades.

  * Automated monthly net payable calculation:
    

    $$
    \text{Net Payable} = \text{Gross Revenue} - (\text{Transport Cost} + \text{Fertilizer Deductions} + \text{Salary Advances})
    $$

  * Automatic transport fee exemption for direct estate-to-factory deliveries.

  * One-click export of bank-ready transfer statements (**Excel, CSV, PDF**).

* **Fertilizer & Beneficiary Item Management:** Full request, approval, borrowing, agent transport tracking, expiration alerts, and automated revenue deduction workflows for fertilizers and beneficiary items (e.g., rice, food).

* **Route & Proximity Visibility:** Powered by **Google Maps API** to display assigned collection agents near registered estates without the battery/data overhead of continuous GPS tracking.

* **Trilingual Accessibility:** Full multi-language support (**English, Sinhala, Tamil**) via `i18next` for field accessibility.

## 👥 User Roles & Permissions

Access is secured using **JWT Authentication** and customizable **Role-Based Access Control (RBAC)** across seven primary stakeholders:

| Role | Platform | Primary Responsibilities | 
| ----- | ----- | ----- | 
| **Tea Estate Owner** | Mobile / Web | Register employees, assign managers, submit leaf selling & fertilizer borrowing requests, track deliveries, and view revenue analytics. | 
| **Tea Estate Manager** | Mobile | Record daily employee plucking weights, submit completion reports, request fertilizer stock, and capture pickup photos. | 
| **Tea Collection Agent** | Mobile | Search pending delivery requests, record measured leaf weights, capture photo proof + on-device owner confirmation, and log manual pickups. | 
| **Tea Receiving Officer** | Mobile / Web | Weigh incoming factory batches, assign tea grades (`Super` / `Normal`), confirm deliveries, and flag weight mismatches. | 
| **Factory Administrator** | Web Portal | Onboard the factory, customize RBAC privileges, manage factory staff, and configure beneficiary item catalogs. | 
| **Factory Officer** | Web Portal | Process monthly estate payouts, manage fertilizer/beneficiary dispatches, log daily expenses/attendance, and export bank transfer files. | 
| **Factory Manager** | Web Portal | Monitor daily/monthly collection dashboards, oversee fertilizer/beneficiary stock & expiration alerts, and review weight/quality complaints. | 

## 🛠 System Architecture & Tech Stack

### Frontend & Mobile

* **Web Admin Portal:** React, TypeScript, Vite

* **Mobile Application:** React Native (Android-first), TypeScript

* **Internationalization:** `i18next` / `react-i18next` (English, Sinhala, Tamil)

### Backend & Data Layer

* **API Server:** Node.js, NestJS (Modular REST API Architecture)

* **Primary Database:** PostgreSQL

* **Offline Mobile Storage:** SQLite

* **Caching Layer:** Redis

### Third-Party Services & Infrastructure

* **Authentication:** JSON Web Tokens (JWT) with RBAC guards

* **Maps & Routing:** Google Maps API

* **Media Storage:** Cloudinary API (Photographic verification evidence)

* **DevOps & Hosting:** Docker, Nginx (Reverse Proxy), GitHub Actions (CI/CD), DigitalOcean (Staging/Demo), AWS / Microsoft Azure (Production)

## 📂 Repository Structure

```
tea-collection-management-system/
├── backend/                  # NestJS REST API, Prisma/TypeORM schemas, RBAC guards
├── web-portal/               # React + Vite web application for factory staff
├── mobile-app/               # React Native mobile app with SQLite offline sync engine
├── infrastructure/           # Docker Compose files, Nginx reverse-proxy configs
├── tests/                    # Cypress E2E suites and Grafana K6 load test scripts
├── docs/                     # SRS, ER diagrams, system architecture, Postman collections
└── .github/workflows/        # GitHub Actions CI/CD pipelines

```

## 🚀 Getting Started

### Prerequisites

* **Node.js** (`v20.x` or higher) & **npm** / **yarn**

* **Docker** & **Docker Compose**

* **PostgreSQL** (`v15+`) and **Redis** (`v7+`) *(if running outside Docker)*

* **Android Studio** & Android SDK *(for building/emulating the React Native mobile app)*

### Local Setup & Installation

1. **Clone the repository**

   ```
   git clone https://github.com/codtrek/tea-collection-management-system.git
   cd tea-collection-management-system
   
   ```

2. **Start Infrastructure Services (PostgreSQL & Redis via Docker)**

   ```
   docker-compose up -d postgres redis
   
   ```

3. **Run the Backend API (NestJS)**

   ```
   cd backend
   npm install
   npm run migration:run
   npm run start:dev
   
   ```

4. **Run the Web Admin Portal (React + Vite)**

   ```
   cd ../web-portal
   npm install
   npm run dev
   
   ```

5. **Run the Mobile Application (React Native - Android)**

   ```
   cd ../mobile-app
   npm install
   npx react-native run-android
   
   ```

## 🧪 Testing & Quality Assurance

The platform incorporates automated testing across unit, end-to-end, and performance layers:

* **Unit & Integration Tests (Jest):**

  ```
  cd backend && npm run test
  
  ```

* **End-to-End Tests (Cypress):**

  ```
  cd web-portal && npx cypress run
  
  ```

* **Load & Stress Testing (Grafana K6):**

  ```
  k6 run tests/load/collection-sync-test.js
  
  ```

## 📅 Project Roadmap & Deliverables

* \[x\] **Phase 1 — Requirement Gathering & System Design:** Stakeholder visits, SRS, ER diagrams, Figma UI/UX prototypes, and system architecture.

* \[x\] **Phase 2 — MVP Release:** JWT/RBAC authentication, daily plucking logs, delivery request state machine, and basic notifications.

* \[ \] **Phase 3 — Beta Release:** Offline SQLite sync queue, Cloudinary photo verification, fertilizer/beneficiary borrowing workflows, weight mismatch complaints, and automated net payout calculations.

* \[ \] **Phase 4 — Final Production Release:** Trilingual localization (`EN` / `SI` / `TA`), Excel/CSV/PDF bank statement exports, K6 load testing, and containerized CI/CD deployment.

## 👨‍💻 Contributors

Developed by **Team Codtrek** .

## 📄 License

This project is developed for academic and industry evaluation purposes by **Codtrek**. All rights reserved.
